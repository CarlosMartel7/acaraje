import fs from "fs";
import os from "os";
import path from "path";

import { diffSchemas, normalizeSchema, SchemaChange } from "../src/update/schema-diff";
import { readGeneratedSchema } from "../src/update/generated-state";
import { generateSeeder } from "../src/steps/generate-seeder";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { sampleSchema } from "./helpers/generated-project";

const tmpDirs: string[] = [];
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-schema-diff-"));
  tmpDirs.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function parsePrisma(text: string) {
  const file = path.join(tmp(), "schema.prisma");
  fs.writeFileSync(file, text);
  return prismaParser(file);
}

function parseSql(text: string) {
  const file = path.join(tmp(), "schema.sql");
  fs.writeFileSync(file, text);
  return sqlParser(file, "Sqlite");
}

const PRISMA = sampleSchema("prisma");
const SQL = sampleSchema("pure-sql");

// [kind, severity, subject] triples: enough to assert classification and order at once.
const summary = (changes: SchemaChange[]) =>
  changes.map((change) => [change.kind, change.severity, [change.model ?? change.enum, change.field].filter(Boolean).join(".")]);

describe("diffSchemas (Prisma)", () => {
  test("finds no changes between a schema and itself, even with declarations reordered", () => {
    const reordered = PRISMA.replace(/(model Category \{[^}]*\})\n\n(model Product)/, "$2").replace(
      "enum Role {",
      "model Category {\n  id   String @id @default(uuid())\n  name String @unique\n  products Product[]\n}\n\nenum Role {",
    );
    const result = diffSchemas(parsePrisma(PRISMA), parsePrisma(reordered));

    expect(normalizeSchema(parsePrisma(reordered)).models.map((m) => m.name)).toEqual(
      normalizeSchema(parsePrisma(PRISMA)).models.map((m) => m.name),
    );
    expect(result.changes).toEqual([]);
  });

  test("classifies added and removed models, fields, type changes and relations", () => {
    const next = PRISMA
      // Review disappears, Manufacturer appears.
      .replace(/model Review \{[\s\S]*?\n\}\n/, "")
      .replace(/\s*reviews\s+Review\[\]/g, "")
      .concat("\nmodel Manufacturer {\n  id      String @id @default(uuid())\n  country String\n}\n")
      // User gains a field; Product.stock changes type.
      .replace(/(model User \{[^}]*?)(\n\})/, "$1\n  nickname  String?$2")
      .replace(/stock\s+Int/, "stock       Float");

    const result = diffSchemas(parsePrisma(PRISMA), parsePrisma(next));

    expect(result.addedModels).toEqual(["Manufacturer"]);
    expect(result.removedModels).toEqual(["Review"]);
    expect(summary(result.changes)).toEqual(
      expect.arrayContaining([
        ["model-added", "info", "Manufacturer"],
        ["field-type-changed", "warning", "Product.stock"],
        ["model-removed", "warning", "Review"],
        ["relation-removed", "warning", "Review.author"],
        ["field-added", "info", "User.nickname"],
      ]),
    );
    expect(result.changedModels).toEqual(expect.arrayContaining(["Product", "User"]));
    expect(result.hasErrors).toBe(false);
  });

  test("reports a likely rename as a removal plus an addition, never as a rename", () => {
    const next = PRISMA.replace("model Category {", "model Department {").replace(/\bCategory\b(?=[\s?])/g, "Department");

    const result = diffSchemas(parsePrisma(PRISMA), parsePrisma(next));

    expect(result.removedModels).toEqual(["Category"]);
    expect(result.addedModels).toEqual(["Department"]);
    expect(summary(result.changes)).toEqual(expect.arrayContaining([["possible-rename", "warning", "Category"]]));
  });

  test("flags a removed enum value as a warning", () => {
    const next = PRISMA.replace(/(enum Role \{[^}]*?)\s+BUYER/, "$1");

    const result = diffSchemas(parsePrisma(PRISMA), parsePrisma(next));

    expect(summary(result.changes)).toEqual([["enum-changed", "warning", "Role"]]);
  });

  test("stops on constructs the generator can't represent: Unsupported types, a provider switch, case-colliding models", () => {
    const unsupported = PRISMA.replace(/(model User \{[^}]*?)(\n\})/, '$1\n  location  Unsupported("geometry")?$2');
    const provider = PRISMA.replace(/provider\s*=\s*"postgresql"/, 'provider = "mysql"');
    const collision = PRISMA.concat("\nmodel user {\n  id String @id\n}\n");

    expect(summary(diffSchemas(parsePrisma(PRISMA), parsePrisma(unsupported)).changes)).toEqual(
      expect.arrayContaining([["unsupported", "error", "User.location"]]),
    );
    expect(diffSchemas(parsePrisma(PRISMA), parsePrisma(provider))).toMatchObject({
      hasErrors: true,
      changes: [expect.objectContaining({ kind: "provider-changed", severity: "error" })],
    });
    expect(summary(diffSchemas(parsePrisma(PRISMA), parsePrisma(collision)).changes)).toEqual(
      expect.arrayContaining([["unsupported", "error", "user"]]),
    );
  });

  test("is deterministic: the same inputs always give identical output", () => {
    const next = PRISMA.replace(/model Review \{[\s\S]*?\n\}\n/, "").replace(/\s*reviews\s+Review\[\]/g, "");
    const first = diffSchemas(parsePrisma(PRISMA), parsePrisma(next));
    const second = diffSchemas(parsePrisma(PRISMA), parsePrisma(next));

    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });
});

describe("diffSchemas (raw SQL)", () => {
  test("finds no changes between a schema and itself", () => {
    expect(diffSchemas(parseSql(SQL), parseSql(SQL)).changes).toEqual([]);
  });

  test("classifies a new table, a dropped table, a new column and a nullability change", () => {
    const next = SQL
      .replace(/CREATE TABLE "Review" \([\s\S]*?\);\n?/, "")
      .concat('\nCREATE TABLE "Manufacturer" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "name" TEXT NOT NULL\n);\n')
      .replace('"name" TEXT NOT NULL,\n  "role"', '"name" TEXT,\n  "phone" TEXT,\n  "role"');

    const result = diffSchemas(parseSql(SQL), parseSql(next));

    expect(result.addedModels).toEqual(["Manufacturer"]);
    expect(result.removedModels).toEqual(["Review"]);
    expect(summary(result.changes)).toEqual(
      expect.arrayContaining([
        ["model-added", "info", "Manufacturer"],
        ["model-removed", "warning", "Review"],
        ["field-added", "info", "User.phone"],
        ["field-changed", "info", "User.name"],
      ]),
    );
  });

  test("reports a removed foreign key as a relation change", () => {
    const next = SQL.replace('"categoryId" INTEGER NOT NULL REFERENCES "Category"("id")', '"categoryId" INTEGER NOT NULL');

    const result = diffSchemas(parseSql(SQL), parseSql(next));

    expect(summary(result.changes)).toEqual(
      expect.arrayContaining([
        ["field-changed", "info", "Product.categoryId"],
        ["relation-removed", "warning", "Product.categoryId"],
      ]),
    );
  });
});

describe("readGeneratedSchema", () => {
  test("reads back the schema generate-seeder baked into lib/parsed-schema.ts", () => {
    for (const schema of [parsePrisma(PRISMA), parseSql(SQL)]) {
      const dir = tmp();
      generateSeeder(schema, "rest", dir);

      const result = readGeneratedSchema(dir);

      expect(result.ok).toBe(true);
      expect(result.ok && normalizeSchema(result.schema)).toEqual(normalizeSchema(schema));
      expect(result.ok && diffSchemas(result.schema, schema).changes).toEqual([]);
    }
  });

  test("reports a missing file", () => {
    expect(readGeneratedSchema(tmp())).toMatchObject({ ok: false, reason: "missing" });
  });

  test("rejects a file that isn't a generated schema literal, without running it against the CLI", () => {
    const dir = tmp();
    fs.mkdirSync(path.join(dir, "lib"));
    const file = path.join(dir, "lib", "parsed-schema.ts");

    fs.writeFileSync(file, "export const somethingElse = 1;\n");
    expect(readGeneratedSchema(dir)).toMatchObject({ ok: false, reason: "unreadable" });

    fs.writeFileSync(file, "export const parsedSchema: PrismaSchema.ParsedSchema = process.exit(1);\n");
    expect(readGeneratedSchema(dir)).toMatchObject({ ok: false, reason: "unreadable" });

    fs.writeFileSync(file, "export const parsedSchema = { models: 'nope' };\n");
    expect(readGeneratedSchema(dir)).toMatchObject({ ok: false, reason: "unreadable" });
  });
});
