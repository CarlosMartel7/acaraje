/**
 * Copies reuse the source's file URLs and storage keys. In a generated panel a file reference is
 * an ordinary column: record writes never manage the stored object (only the Drive pages upload
 * and delete objects, by explicit key). So replacing or deleting a reference on one record leaves
 * the file in place for every other record that still points at it. These tests pin that down,
 * so that if attachment cleanup is ever added to record writes, it has to account for shared
 * references.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-dup-files-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

const PRISMA_SCHEMA = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Document {
  id         String  @id @default(uuid())
  title      String
  fileUrl    String
  storageKey String?
  thumbKey   String? @unique
}
`;

const SQL_SCHEMA = `CREATE TABLE "Document" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "title" TEXT NOT NULL,
  "fileUrl" TEXT NOT NULL,
  "storageKey" TEXT,
  "thumbKey" TEXT UNIQUE
);
`;

function parsePrisma(): PrismaSchema.ParsedSchema {
  const dir = tmpDir("schema");
  fs.writeFileSync(path.join(dir, "schema.prisma"), PRISMA_SCHEMA);
  return prismaParser(path.join(dir, "schema.prisma"));
}

function parseSql(): PrismaSchema.ParsedSchema {
  const dir = tmpDir("schema");
  fs.writeFileSync(path.join(dir, "schema.sql"), SQL_SCHEMA);
  return sqlParser(path.join(dir, "schema.sql"), "Sqlite");
}

describe("file references in the prefill", () => {
  test.each([
    ["Prisma", parsePrisma],
    ["pure SQL", parseSql],
  ])("%s: URLs and storage keys are copied; a unique key is left for the copy to get its own", (_label, parse) => {
    const schema = parse();
    const appDir = tmpDir("lib");
    generateCRUD(schema, _label === "Prisma" ? "prisma" : "pure-sql", "rest", appDir);
    const duplication = loadGeneratedModule(appDir, "lib/crud/duplication.ts");

    const plan = duplication.planDuplication(schema, "Document");
    const source = { id: 1, title: "Contract", fileUrl: "https://files/contract.pdf", storageKey: "docs/contract.pdf", thumbKey: "thumbs/contract.png" };
    expect(duplication.buildDuplicatePrefill(plan, source)).toEqual({
      title: "Contract",
      fileUrl: "https://files/contract.pdf",
      storageKey: "docs/contract.pdf",
    });
    // Edit before can replace the reference with another file for every copy.
    expect(duplication.duplicationIssues(plan, { title: "Contract", fileUrl: "https://files/other.pdf" }, 5, source)).toEqual([]);
  });
});

describe("record writes never manage stored files", () => {
  test.each([
    ["prisma", "rest"],
    ["prisma", "trpc"],
    ["pure-sql", "rest"],
    ["pure-sql", "trpc"],
  ] as const)("%s/%s: no CRUD route, handler or lib/crud module writes or deletes stored files", (orm, api) => {
    const appDir = tmpDir(`${orm}-${api}`);
    generateCRUD(orm === "prisma" ? parsePrisma() : parseSql(), orm, api, appDir);

    const files: string[] = [];
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else files.push(full);
      }
    };
    for (const dir of ["app/api/crud", "server/trpc/routers/crud", "lib/crud"]) walk(path.join(appDir, dir));

    expect(files.length).toBeGreaterThan(0);
    // Only the mapped-field check (lib/crud/field-writes.ts) reaches storage, and only to read a
    // reference's metadata before a save.
    for (const file of files) {
      const relative = path.relative(appDir, file);
      const text = fs.readFileSync(file, "utf-8");
      const reachesStorage = /@\/lib\/storage/.test(text) && relative !== path.join("lib", "crud", "field-writes.ts");
      const changesStorage = /deleteFile|removeObject|writeFile|uploadFile|uploadDriveFile|\bdel\(|\bput\(/.test(text);
      expect({ file: relative, reachesStorage, changesStorage }).toEqual({ file: relative, reachesStorage: false, changesStorage: false });
    }
  });

  test("replacing or deleting the reference on one record leaves it on the copy (pure SQL, real database)", async () => {
    const schema = parseSql();
    const appDir = tmpDir("sqlite");
    generateCRUD(schema, "pure-sql", "rest", appDir);
    const { db, close } = createSqliteKysely(SQL_SCHEMA);
    try {
      const deleted: string[] = [];
      const stubs = {
        "next/server": nextServerStub,
        "@/lib/db": { db },
        "@/lib/parsed-schema": { parsedSchema: schema },
        // Would record any object removal, if a record write ever reached storage.
        "@/lib/storage": { getStorage: () => ({ deleteFile: async (key: string) => void deleted.push(key) }) },
      };
      const index = loadGeneratedModule(appDir, "app/api/crud/Document/route.ts", stubs);
      const byId = loadGeneratedModule(appDir, "app/api/crud/Document/[id]/route.ts", stubs);
      const duplication = loadGeneratedModule(appDir, "lib/crud/duplication.ts");
      const json = (body: unknown) => ({ json: async () => body, headers: new Headers() }) as any;
      const params = (id: unknown) => ({ params: Promise.resolve({ id: String(id) }) });

      const source = (await index.POST(json({ title: "Contract", fileUrl: "https://files/c.pdf", storageKey: "docs/c.pdf" }))).body;
      const plan = duplication.planDuplication(schema, "Document");
      const copy = (await index.POST(json(duplication.buildDuplicatePrefill(plan, source)))).body;
      expect(copy).toMatchObject({ fileUrl: "https://files/c.pdf", storageKey: "docs/c.pdf" });
      expect(copy.id).not.toBe(source.id);

      await byId.PUT(json({ storageKey: "docs/replaced.pdf" }), params(source.id));
      expect((await byId.GET({} as any, params(copy.id))).body.storageKey).toBe("docs/c.pdf");

      await byId.DELETE({ headers: new Headers() } as any, params(source.id));
      expect((await byId.GET({} as any, params(copy.id))).body).toMatchObject({ fileUrl: "https://files/c.pdf", storageKey: "docs/c.pdf" });
      expect(deleted).toEqual([]);
    } finally {
      close();
    }
  });
});
