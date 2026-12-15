/**
 * Data Import runs the same mapped field checks as record saves (lib/crud/field-writes.ts), in
 * the validation both the preview and the confirmation run, for Prisma and for Kysely on SQLite:
 * colors are refused unless valid and stored normalized, file references must exist in storage
 * within the field's limits, multiple fields take a JSON list (also from a SQLite TEXT column),
 * and a file named on many rows is looked up once. Confirming writes the normalized values.
 * Import routes are the same REST routes in REST and tRPC panels.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { validateDesignConfig } from "../src/shared/design-config";
import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { loadGeneratedModule } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

type Orm = "prisma" | "pure-sql";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

const PRISMA_SCHEMA = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Product {
  id           String  @id @default(uuid())
  name         String
  accentColor  String?
  coverPath    String?
  galleryPaths Json?
}
`;

const SQL_SCHEMA = `CREATE TABLE "Product" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "accentColor" TEXT,
  "coverPath" TEXT,
  "galleryPaths" JSON,
  "attachmentPaths" TEXT
);
`;

const MAPPINGS = [
  { model: "Product", field: "accentColor", kind: "color" },
  { model: "Product", field: "coverPath", kind: "file", media: "image", acceptedMimeTypes: ["image/*"] },
  { model: "Product", field: "galleryPaths", kind: "file", media: "image", multiple: true, maxItems: 2 },
];
// A SQLite table may keep a multiple field in TEXT; Prisma's String can't hold one.
const SQL_ONLY_MAPPINGS = [{ model: "Product", field: "attachmentPaths", kind: "file", media: "document", multiple: true }];

const STORED: Record<string, { size: number; contentType: string }> = {
  "covers/lamp.png": { size: 100, contentType: "image/png" },
  "gallery/a.png": { size: 100, contentType: "image/png" },
  "gallery/b.png": { size: 100, contentType: "image/png" },
  "docs/spec.pdf": { size: 100, contentType: "application/pdf" },
};

function panel(orm: Orm) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-import-mapped-${orm}-`));
  tmpDirs.push(dir);
  const schemaFile = path.join(dir, orm === "prisma" ? "schema.prisma" : "schema.sql");
  fs.writeFileSync(schemaFile, orm === "prisma" ? PRISMA_SCHEMA : SQL_SCHEMA);
  const schema = orm === "prisma" ? prismaParser(schemaFile) : sqlParser(schemaFile, "Sqlite");
  const result = validateDesignConfig({
    DATABASE: { config: orm === "prisma" ? { orm } : { orm, provider: "sqlite" } },
    FIELDS: { config: { mappings: orm === "prisma" ? MAPPINGS : [...MAPPINGS, ...SQL_ONLY_MAPPINGS] } },
  });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  generateCRUD(schema, orm, "rest", dir, result.config.FIELDS.config.mappings);

  const lookups: string[] = [];
  const storage = {
    getObjectStorage: () => ({
      fileInfo: async (key: string) => {
        lookups.push(key);
        const file = STORED[key];
        return file ? { ...file, version: "v1", lastModified: new Date() } : null;
      },
    }),
  };

  const created: Record<string, unknown>[] = [];
  const sqlite = orm === "pure-sql" ? createSqliteKysely(SQL_SCHEMA) : null;
  const prismaClient = { product: { create: async ({ data }: any) => created.push(data), findMany: async () => [] } };
  const stubs: Record<string, unknown> = {
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/storage": storage,
    ...(sqlite ? { "@/lib/db": { db: sqlite.db } } : { "@/lib/prisma": { prisma: prismaClient }, "@prisma/client": { Prisma: { DbNull: Symbol("DbNull") } } }),
  };
  const { validateImport } = loadGeneratedModule(dir, "lib/import/validate.ts", stubs);
  const { commitImport, importPreviewToken } = loadGeneratedModule(dir, "lib/import/commit.ts", stubs);
  const { importReader, createImportRecords } = loadGeneratedModule(dir, "lib/import/store.ts", stubs);
  const { importSchema } = loadGeneratedModule(dir, "lib/import/import-schema.ts", stubs);
  const { parseImportFile } = loadGeneratedModule(dir, "lib/import/parse.ts", stubs);

  const read = (text: string) => {
    const fileBytes = new TextEncoder().encode(text);
    const file = parseImportFile("products.csv", fileBytes, { maxBytes: 1 << 20, maxRows: 100 });
    const mappings = file.columns.map((column: string) => ({ column, target: { field: column } }));
    return { file, fileBytes, mappings };
  };

  return {
    lookups,
    preview: (text: string) => {
      const { file, mappings } = read(text);
      return validateImport({ file, mappings, model: "Product", schema: importSchema, reader: importReader });
    },
    /** Previews, then confirms that preview, as the dialog does; returns the records written. */
    confirm: async (text: string) => {
      const { file, fileBytes, mappings } = read(text);
      const validation = await validateImport({ file, mappings, model: "Product", schema: importSchema, reader: importReader });
      const previewToken = await importPreviewToken({ model: "Product", fileName: "products.csv", fileBytes, mappings, validation });
      const tx = sqlite ? sqlite.db : prismaClient;
      const result = await commitImport({
        requestId: "r1", model: "Product", fileName: "products.csv", fileBytes, file, mappings, previewToken, schema: importSchema,
        deps: {
          reader: importReader,
          findImportBatch: async () => null,
          runImportBatch: async (_id: string, _model: string, work: (tx: unknown) => Promise<unknown>) => ({ replayed: false, outcome: await work(tx) }),
          createImportRecords,
        },
      });
      const rows = sqlite ? await sqlite.db.selectFrom("Product").selectAll().execute() : created;
      return { result, rows };
    },
  };
}

const issues = (validation: any, row: number) => validation.rejected.find((r: any) => r.number === row)?.issues ?? [];

describe.each(["prisma", "pure-sql"] as const)("Data Import of mapped fields (%s)", (orm) => {
  test("refuses invalid colors and keeps valid ones normalized", async () => {
    const validation = await panel(orm).preview("name,accentColor\nA,not-a-color\nB,#AABBCC\nC,\n");
    expect(issues(validation, 2)).toEqual([{ field: "accentColor", column: "accentColor", message: "must be a color written as #RRGGBB" }]);
    expect(validation.valid).toEqual([
      { number: 3, data: { name: "B", accentColor: "#aabbcc" } },
      { number: 4, data: { name: "C" } },
    ]);
  });

  test("refuses missing files, wrong types and lists over their limit; accepts stored files", async () => {
    const validation = await panel(orm).preview(
      [
        "name,coverPath,galleryPaths",
        "A,covers/missing.png,",
        "B,docs/spec.pdf,",
        'C,,"[""gallery/a.png"",""gallery/missing.png""]"',
        'D,,"[""gallery/a.png"",""gallery/b.png"",""covers/lamp.png""]"',
        'E,covers/lamp.png,"[""gallery/b.png"",""gallery/a.png""]"',
      ].join("\n") + "\n",
    );
    expect(issues(validation, 2)).toEqual([{ field: "coverPath", column: "coverPath", message: '"covers/missing.png" was not found in storage' }]);
    expect(issues(validation, 3)).toEqual([{ field: "coverPath", column: "coverPath", message: '"docs/spec.pdf" is application/pdf; this field accepts image/*' }]);
    expect(issues(validation, 4)).toEqual([{ field: "galleryPaths", column: "galleryPaths", message: 'Item 2: "gallery/missing.png" was not found in storage' }]);
    expect(issues(validation, 5)).toEqual([{ field: "galleryPaths", column: "galleryPaths", message: "holds at most 2 files; remove 1" }]);
    expect(validation.valid).toEqual([{ number: 6, data: { name: "E", coverPath: "covers/lamp.png", galleryPaths: ["gallery/b.png", "gallery/a.png"] } }]);
  });

  test("looks up a file named on many rows once", async () => {
    const imports = panel(orm);
    const validation = await imports.preview("name,coverPath\nA,covers/lamp.png\nB,covers/lamp.png\nC,covers/lamp.png\n");
    expect(validation.valid).toHaveLength(3);
    expect(imports.lookups).toEqual(["covers/lamp.png"]);
  });

  test("confirming writes the normalized values the preview showed", async () => {
    const { result, rows } = await panel(orm).confirm('name,accentColor,coverPath,galleryPaths\nLamp,#AABBCC,covers/lamp.png,"[""gallery/a.png""]"\n');
    expect(result.status).toBe("committed");
    expect(rows).toEqual([
      expect.objectContaining({
        name: "Lamp",
        accentColor: "#aabbcc",
        coverPath: "covers/lamp.png",
        galleryPaths: orm === "prisma" ? ["gallery/a.png"] : '["gallery/a.png"]',
      }),
    ]);
  });
});

describe("a multiple field in a SQLite TEXT column", () => {
  test("takes a JSON list, checks each file and stores the list as JSON text", async () => {
    const imports = panel("pure-sql");
    const validation = await imports.preview('name,attachmentPaths\nA,"[""docs/spec.pdf""]"\nB,docs/spec.pdf\nC,"[""docs/missing.pdf""]"\n');
    expect(validation.valid).toEqual([{ number: 2, data: { name: "A", attachmentPaths: '["docs/spec.pdf"]' } }]);
    expect(issues(validation, 3)).toEqual([{ field: "attachmentPaths", column: "attachmentPaths", message: "must be a JSON list of file paths or URLs" }]);
    expect(issues(validation, 4)).toEqual([{ field: "attachmentPaths", column: "attachmentPaths", message: 'Item 1: "docs/missing.pdf" was not found in storage' }]);

    const { rows } = await imports.confirm('name,attachmentPaths\nZ,"[""docs/spec.pdf""]"\n');
    expect(rows).toEqual([expect.objectContaining({ name: "Z", attachmentPaths: '["docs/spec.pdf"]' })]);
  });
});
