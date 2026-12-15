/**
 * The export column metadata (lib/export/columns.ts): which columns each model exports, their
 * keys, labels, order, visibility and value types. The module is loaded from a freshly generated
 * app and run against schemas parsed by the real Prisma and SQL parsers.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser, type SqlDatabaseType } from "../src/steps/sql-parser";
import { loadGeneratedModule } from "./helpers/generated-module";

const SAMPLE_DBS = path.join(__dirname, "sampleDBs");
const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-export-columns-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

function parsePrisma(source: string): PrismaSchema.ParsedSchema {
  const file = path.join(tmpDir("prisma-schema"), "schema.prisma");
  fs.writeFileSync(file, source);
  return prismaParser(file);
}

function parseSql(source: string, dbType: SqlDatabaseType): PrismaSchema.ParsedSchema {
  const file = path.join(tmpDir("sql-schema"), "schema.sql");
  fs.writeFileSync(file, source);
  return sqlParser(file, dbType);
}

/** Generates a panel for 'schema' and loads its lib/export/export-schema.ts and columns.ts. */
function exportModules(schema: PrismaSchema.ParsedSchema, orm: "prisma" | "pure-sql") {
  const dir = tmpDir(orm);
  generateCRUD(schema, orm, "rest", dir);
  const stubs = { "@/lib/parsed-schema": { parsedSchema: schema } };
  return {
    columns: loadGeneratedModule(dir, "lib/export/columns.ts", stubs),
    exportSchema: loadGeneratedModule(dir, "lib/export/export-schema.ts", stubs).exportSchema,
  };
}

const typesOf = (source: { columns: { key: string; type: string }[] }) =>
  Object.fromEntries(source.columns.map((c) => [c.key, c.type]));

describe("Prisma schemas", () => {
  test("the sample marketplace exports record columns in schema order, labelled by key", () => {
    const { exportSchema } = exportModules(prismaParser(path.join(SAMPLE_DBS, "schema.prisma")), "prisma");
    const product = exportSchema.sources.Product;

    // Relation fields (seller, category, orderItems, reviews) hold other records, not columns.
    expect(product.columns.map((c: any) => c.key)).toEqual([
      "id", "name", "price", "stock", "status", "sellerId", "categoryId", "createdAt",
    ]);
    expect(product.columns.every((c: any) => c.label === c.key && c.visible)).toBe(true);
    expect(typesOf(product)).toEqual({
      id: "uuid",
      name: "string",
      price: "decimal",
      stock: "integer",
      status: "enum",
      // Foreign keys inherit the UUID type of the id they reference.
      sellerId: "uuid",
      categoryId: "uuid",
      createdAt: "datetime",
    });
  });

  test("types every scalar kind, native UUID columns and UUID foreign keys", () => {
    const schema = parsePrisma(`
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Account {
  id         String   @id @db.Uuid @default(dbgenerated("gen_random_uuid()"))
  externalId String   @default(uuid(7))
  // Free text that happens to hold UUIDs is still text.
  note       String
  code       String
  visits     BigInt
  ratio      Float
  active     Boolean
  data       Json
  avatar     Bytes?
  tags       String[]
  slug       String   @default(cuid())
  invoices   Invoice[]
}

model Invoice {
  id        Int     @id @default(autoincrement())
  account   Account @relation(fields: [accountId], references: [id])
  accountId String  @db.Uuid
  owner     Account? @relation("owner", fields: [ownerRef], references: [externalId])
  ownerRef  String?
  number    String
}
`);
    const { exportSchema } = exportModules(schema, "prisma");

    expect(typesOf(exportSchema.sources.Account)).toEqual({
      id: "uuid",
      externalId: "uuid",
      note: "string",
      code: "string",
      visits: "bigint",
      ratio: "float",
      active: "boolean",
      data: "json",
      avatar: "bytes",
      tags: "json",
      slug: "string",
    });
    expect(typesOf(exportSchema.sources.Invoice)).toEqual({
      id: "integer",
      accountId: "uuid",
      ownerRef: "uuid",
      number: "string",
    });
  });

  test("never lists restricted fields, and shows only the first eight columns by default", () => {
    const fields = Array.from({ length: 10 }, (_, i) => `  f${i} String`).join("\n");
    const schema = parsePrisma(`
model Admin {
  id           Int    @id @default(autoincrement())
  passwordHash String
${fields}
}
`);
    const { exportSchema, columns } = exportModules(schema, "prisma");
    const admin = exportSchema.sources.Admin;

    expect(admin.columns.map((c: any) => c.key)).toEqual(["id", ...Array.from({ length: 10 }, (_, i) => `f${i}`)]);
    expect(admin.columns.filter((c: any) => c.visible).map((c: any) => c.key)).toEqual(
      ["id", "f0", "f1", "f2", "f3", "f4", "f5", "f6"],
    );
    expect(columns.selectExportColumns(admin, "visible")).toHaveLength(8);
    expect(columns.selectExportColumns(admin, "all")).toHaveLength(11);
  });
});

describe("SQL schemas", () => {
  test.each([
    ["Sqlite", "schema.sqlite.sql"],
    ["Mysql", "schema.mysql.sql"],
    ["PostgreSql", "schema.postgresql.sql"],
  ] as [SqlDatabaseType, string][])("the %s sample exports every column, foreign keys included", (dbType, file) => {
    const schema = sqlParser(path.join(SAMPLE_DBS, file), dbType);
    const { exportSchema } = exportModules(schema, "pure-sql");

    for (const model of schema.models) {
      expect(exportSchema.sources[model.name].columns.map((c: any) => c.key)).toEqual(
        model.fields.map((f) => f.name).filter((name) => name !== "passwordHash"),
      );
    }
  });

  test("types PostgreSQL columns, UUID foreign keys included", () => {
    const schema = parseSql(
      `
CREATE TABLE "Customer" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" VARCHAR(80) NOT NULL,
  "reference" TEXT,
  "visits" BIGINT NOT NULL,
  "balance" NUMERIC(12, 2),
  "score" DOUBLE PRECISION,
  "vip" BOOLEAN NOT NULL,
  "joinedAt" TIMESTAMPTZ NOT NULL,
  "opensAt" TIME,
  "prefs" JSONB,
  "photo" BYTEA
);

CREATE TABLE "Visit" (
  "id" SERIAL PRIMARY KEY,
  "customerId" UUID NOT NULL REFERENCES "Customer"("id"),
  "legacyRef" TEXT
);
`,
      "PostgreSql",
    );
    const { exportSchema } = exportModules(schema, "pure-sql");

    expect(typesOf(exportSchema.sources.Customer)).toEqual({
      id: "uuid",
      name: "string",
      reference: "string",
      visits: "bigint",
      balance: "decimal",
      score: "float",
      vip: "boolean",
      joinedAt: "datetime",
      opensAt: "string",
      prefs: "json",
      photo: "bytes",
    });
    expect(typesOf(exportSchema.sources.Visit)).toEqual({ id: "integer", customerId: "uuid", legacyRef: "string" });
  });

  test("a text column referencing a UUID column is a UUID column", () => {
    // SQLite has no UUID type; MySQL and SQLite columns holding UUIDs are text unless typed UUID.
    const schema = parseSql(
      `
CREATE TABLE "Parent" (
  "id" UUID PRIMARY KEY
);

CREATE TABLE "Child" (
  "id" INTEGER PRIMARY KEY,
  "parentId" TEXT REFERENCES "Parent"("id"),
  "uuidLike" TEXT
);
`,
      "Sqlite",
    );
    const { exportSchema } = exportModules(schema, "pure-sql");

    expect(typesOf(exportSchema.sources.Child)).toEqual({ id: "integer", parentId: "uuid", uuidLike: "string" });
  });
});

test("finds a source by exact or case-insensitive name", () => {
  const { exportSchema, columns } = exportModules(prismaParser(path.join(SAMPLE_DBS, "schema.prisma")), "prisma");

  expect(columns.findExportSource(exportSchema, "OrderItem")?.name).toBe("OrderItem");
  expect(columns.findExportSource(exportSchema, "orderitem")?.name).toBe("OrderItem");
  expect(columns.findExportSource(exportSchema, "Nope")).toBeNull();
  expect(columns.findExportSource(exportSchema, "constructor")).toBeNull();
});
