/**
 * Data Import's schema contract (lib/import/metadata.ts): for each kind of schema the generator
 * accepts, which tables can be imported into, which columns an import writes and how, which it
 * skips (the generated primary key above all), the unique constraints duplicates are checked
 * against, and the related records a foreign key can be looked up by. The metadata module is
 * generated, loaded and run on the parsed sample schemas.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { IMPORT_LEDGER_TABLE, importLedgerCollision, isPrismaImportLedger, isSqlImportLedger, prismaLedgerModel } from "../src/shared/import-ledger";
import { loadGeneratedModule } from "./helpers/generated-module";

const SAMPLE_DBS = path.join(__dirname, "sampleDBs");
const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-metadata-"));
  tmpDirs.push(dir);
  return dir;
}

const sampleSchema = parseFile("schema.prisma");
const appDir = tmpDir();
generateCRUD(sampleSchema, "prisma", "rest", appDir);
const { buildImportSchema } = loadGeneratedModule(appDir, "lib/import/metadata.ts");

function parseFile(file: string, dbType?: "Sqlite" | "PostgreSql" | "Mysql"): PrismaSchema.ParsedSchema {
  const full = path.join(SAMPLE_DBS, file);
  return dbType ? sqlParser(full, dbType) : prismaParser(full);
}

function parseText(text: string, dbType?: "Sqlite" | "PostgreSql" | "Mysql"): PrismaSchema.ParsedSchema {
  const file = path.join(tmpDir(), dbType ? "schema.sql" : "schema.prisma");
  fs.writeFileSync(file, text);
  return dbType ? sqlParser(file, dbType) : prismaParser(file);
}

const field = (config: any, name: string) => config.fields.find((f: any) => f.name === name);
const fieldNames = (config: any) => config.fields.map((f: any) => f.name);

describe("Prisma schema (PostgreSQL sample)", () => {
  const schema = buildImportSchema(sampleSchema);

  test("skips the generated primary key and the timestamps Prisma keeps, writes every other column", () => {
    const user = schema.models.User;
    expect(user.importable).toBe(true);
    expect(user.primaryKey).toEqual(["id"]);
    expect(fieldNames(user)).toEqual(["email", "name", "role"]);
    expect(user.skipped.map((s: any) => s.name)).toEqual(["id", "createdAt"]);
    expect(user.skipped[0].reason).toMatch(/Primary key/);
  });

  test("describes each column's value kind, nullability and default", () => {
    const user = schema.models.User;
    expect(field(user, "email")).toMatchObject({ kind: "string", label: "Email", required: true, nullable: false, hasDefault: false });
    expect(field(user, "role")).toMatchObject({ kind: "enum", enumValues: ["ADMIN", "SELLER", "BUYER"], required: false, hasDefault: true });

    const product = schema.models.Product;
    expect(field(product, "price").kind).toBe("decimal");
    expect(field(product, "stock")).toMatchObject({ kind: "int", hasDefault: true, required: false });
    expect(field(schema.models.Review, "comment")).toMatchObject({ kind: "string", nullable: true, required: false });
  });

  test("foreign keys take the referenced key's format and can be looked up by the target's unique columns", () => {
    const product = schema.models.Product;
    // User.id is a uuid() key, so sellerId only accepts full UUIDs.
    expect(field(product, "sellerId")).toMatchObject({
      kind: "uuid",
      label: "Seller id",
      relation: { target: "User", targetField: "id", lookupFields: ["email"] },
    });
    expect(field(product, "categoryId").relation).toEqual({ target: "Category", targetField: "id", lookupFields: ["name"] });
    // Relation fields themselves aren't columns.
    expect(fieldNames(product)).not.toContain("seller");
    expect(product.skipped.map((s: any) => s.name)).not.toContain("seller");
  });

  test("collects single and composite unique constraints over writable columns", () => {
    expect(schema.models.User.uniqueSets).toEqual([["email"]]);
    expect(schema.models.Review.uniqueSets).toEqual([["productId", "authorId"]]);
    expect(schema.models.Product.uniqueSets).toEqual([]);
  });

  test("records the datasource provider", () => {
    expect(schema.provider).toBe("postgresql");
  });
});

describe.each([
  ["SQLite", "schema.sqlite.sql", "Sqlite", { user: "User", product: "Product", review: "Review", sellerFk: "sellerId", reviewUnique: ["productId", "authorId"] }],
  ["PostgreSQL", "schema.postgresql.sql", "PostgreSql", { user: "User", product: "Product", review: "Review", sellerFk: "sellerId", reviewUnique: ["productId", "authorId"] }],
  ["MySQL", "schema.mysql.sql", "Mysql", { user: "user", product: "product", review: "review", sellerFk: "seller_id", reviewUnique: ["product_id", "author_id"] }],
] as const)("pure-SQL schema (%s sample)", (_label, file, dbType, names) => {
  const schema = buildImportSchema(parseFile(file, dbType));

  test("treats the auto-increment / serial primary key as generated", () => {
    const user = schema.models[names.user];
    expect(user.importable).toBe(true);
    expect(user.primaryKey).toEqual(["id"]);
    expect(fieldNames(user)).not.toContain("id");
    expect(field(user, "email")).toMatchObject({ kind: "string", required: true });
    expect(field(user, "role").kind).toBe("enum");
    expect(field(user, "role").enumValues).toEqual(["ADMIN", "SELLER", "BUYER"]);
  });

  test("resolves foreign keys from the recorded column pairs", () => {
    expect(field(schema.models[names.product], names.sellerFk)).toMatchObject({
      kind: "int",
      relation: { target: names.user, targetField: "id", lookupFields: ["email"] },
    });
  });

  test("reads unique constraints declared on the column and on the table", () => {
    expect(schema.models[names.user].uniqueSets).toEqual([["email"]]);
    expect(schema.models[names.review].uniqueSets).toEqual([names.reviewUnique]);
  });
});

describe("primary keys an import can't leave to the database", () => {
  test("a Prisma key without a default makes the model impossible to import into", () => {
    const schema = buildImportSchema(
      parseText(`
datasource db { provider = "sqlite"
 url = "file:dev.db" }
model Country {
  code String @id
  name String
}
model Tag {
  id   Int    @id @default(autoincrement())
  name String
}
`),
    );
    expect(schema.models.Country).toMatchObject({ importable: false, primaryKey: ["code"] });
    expect(schema.models.Country.reason).toMatch(/primary key \(code\) isn't generated/);
    expect(schema.models.Tag.importable).toBe(true);
  });

  test("a Prisma composite @@id is never generated", () => {
    const schema = buildImportSchema(
      parseText(`
datasource db { provider = "postgresql"
 url = env("DATABASE_URL") }
model Membership {
  userId  Int
  groupId Int
  role    String
  @@id([userId, groupId])
}
`),
    );
    expect(schema.models.Membership).toMatchObject({ importable: false, primaryKey: ["userId", "groupId"] });
    expect(fieldNames(schema.models.Membership)).toEqual(["role"]);
  });

  test("SQLite's INTEGER PRIMARY KEY aliases the rowid and is generated; a TEXT key without a default isn't", () => {
    const schema = buildImportSchema(
      parseText(
        `CREATE TABLE "note" (
  "id" INTEGER PRIMARY KEY,
  "body" TEXT NOT NULL
);
CREATE TABLE "setting" (
  "key" TEXT PRIMARY KEY,
  "value" TEXT
);
CREATE TABLE "pair" (
  "a" INTEGER NOT NULL,
  "b" INTEGER NOT NULL,
  PRIMARY KEY ("a", "b")
);`,
        "Sqlite",
      ),
    );
    expect(schema.models.note.importable).toBe(true);
    expect(schema.models.setting.importable).toBe(false);
    expect(schema.models.pair.importable).toBe(false);
  });

  test("PostgreSQL identity columns and uuid defaults are generated", () => {
    const schema = buildImportSchema(
      parseText(
        `CREATE TABLE "event" (
  "id" BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "name" TEXT NOT NULL
);
CREATE TABLE "token" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "owner" UUID NOT NULL
);`,
        "PostgreSql",
      ),
    );
    expect(schema.models.event.importable).toBe(true);
    expect(schema.models.token.importable).toBe(true);
    expect(field(schema.models.token, "owner").kind).toBe("uuid");
  });
});

describe("column kinds and skipped columns", () => {
  const schema = buildImportSchema(
    parseText(`
datasource db { provider = "postgresql"
 url = env("DATABASE_URL") }
model Doc {
  id        String   @id @default(cuid())
  ref       String   @db.Uuid
  meta      Json?
  tags      String[]
  views     BigInt   @default(0)
  ratio     Float
  done      Boolean  @default(false)
  blob      Bytes?
  updatedAt DateTime @updatedAt
  createdAt DateTime
}
model Locked {
  id   Int   @id @default(autoincrement())
  data Bytes
}
`),
  );

  test("maps every supported Prisma type to a value kind", () => {
    const doc = schema.models.Doc;
    expect(field(doc, "ref").kind).toBe("uuid");
    expect(field(doc, "meta")).toMatchObject({ kind: "json", nullable: true });
    expect(field(doc, "views").kind).toBe("bigint");
    expect(field(doc, "ratio").kind).toBe("float");
    expect(field(doc, "done").kind).toBe("boolean");
  });

  test("a createdAt without a default is an ordinary column; @updatedAt is kept by Prisma", () => {
    const doc = schema.models.Doc;
    expect(field(doc, "createdAt")).toMatchObject({ kind: "datetime", required: true });
    expect(doc.skipped.find((s: any) => s.name === "updatedAt").reason).toMatch(/automatically/);
  });

  test("lists and unsupported types are skipped, and block the model only when a create needs them", () => {
    const doc = schema.models.Doc;
    expect(doc.skipped.map((s: any) => s.name)).toEqual(["id", "tags", "blob", "updatedAt"]);
    expect(doc.importable).toBe(true);
    expect(schema.models.Locked.importable).toBe(false);
    expect(schema.models.Locked.reason).toMatch(/required column data can't be imported/);
  });
});

describe("the import ledger is never a panel table", () => {
  test("the Prisma parser leaves the ledger model out", () => {
    const text = fs.readFileSync(path.join(SAMPLE_DBS, "schema.prisma"), "utf-8") + "\n" + prismaLedgerModel("postgresql") + "\n";
    const parsed = parseText(text);
    expect(parsed.models.map((m) => m.name)).toEqual(sampleSchema.models.map((m) => m.name));
  });

  test("the SQL parser leaves the ledger table out", () => {
    const text =
      fs.readFileSync(path.join(SAMPLE_DBS, "schema.sqlite.sql"), "utf-8") +
      `\nCREATE TABLE IF NOT EXISTS "${IMPORT_LEDGER_TABLE}" (\n  "id" VARCHAR(64) PRIMARY KEY,\n  "model" VARCHAR(255) NOT NULL,\n  "outcome" TEXT NOT NULL,\n  "created_at" VARCHAR(32) NOT NULL\n);\n`;
    const parsed = parseText(text, "Sqlite");
    expect(parsed.models.map((m) => m.name)).not.toContain(IMPORT_LEDGER_TABLE);
    expect(parsed.models).toHaveLength(6);
  });

  test("only the ledger's name, table and columns together make a model the ledger", () => {
    const fields = ["id", "model", "outcome", "createdAt"];
    expect(isPrismaImportLedger({ name: "AcarajeImportBatch", mapName: IMPORT_LEDGER_TABLE, fieldNames: [...fields].reverse() })).toBe(true);
    expect(isPrismaImportLedger({ name: "AcarajeImportBatch", mapName: "customer_batches", fieldNames: fields })).toBe(false);
    expect(isPrismaImportLedger({ name: "AcarajeImportBatch", mapName: IMPORT_LEDGER_TABLE, fieldNames: ["id", "label"] })).toBe(false);
    expect(isPrismaImportLedger({ name: "Batch", mapName: IMPORT_LEDGER_TABLE, fieldNames: fields })).toBe(false);
    expect(isSqlImportLedger({ name: "ACARAJE_IMPORT_BATCHES", columnNames: ["id", "model", "outcome", "created_at"] })).toBe(true);
    expect(isSqlImportLedger({ name: IMPORT_LEDGER_TABLE, columnNames: ["id", "outcome"] })).toBe(false);
  });

  test("a kept model taking the ledger's model name or table is a collision, named in the reason", () => {
    expect(importLedgerCollision([{ name: "User" }], "prisma")).toBeNull();
    expect(importLedgerCollision([{ name: "AcarajeImportBatch", mapName: "customer_batches" }], "prisma")).toMatch(/^The schema's model AcarajeImportBatch isn't/);
    expect(importLedgerCollision([{ name: "Batch", mapName: IMPORT_LEDGER_TABLE }], "prisma")).toMatch(/model Batch/);
    expect(importLedgerCollision([{ name: IMPORT_LEDGER_TABLE }], "pure-sql")).toMatch(/^The schema's table acaraje_import_batches isn't .* Rename that table/);
  });

  test("the ledger model stores MySQL outcomes as MEDIUMTEXT", () => {
    expect(prismaLedgerModel("mysql")).toContain("outcome   String   @db.MediumText");
    expect(prismaLedgerModel("postgresql")).toContain('@@map("acaraje_import_batches")');
  });
});
