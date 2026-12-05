/**
 * Record duplication rules (lib/crud/duplication.ts), run as the generator writes them against
 * schemas parsed by both parsers: what a copy carries over, what the create flow generates again,
 * and which unique constraints a copy can hit.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser, SqlDatabaseType } from "../src/steps/sql-parser";
import { loadGeneratedModule } from "./helpers/generated-module";

const SAMPLE_DBS = path.join(__dirname, "sampleDBs");
const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpFile(name: string, text: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-duplication-schema-"));
  tmpDirs.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

const libDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-duplication-"));
tmpDirs.push(libDir);
generateCRUD(prismaParser(path.join(SAMPLE_DBS, "schema.prisma")), "prisma", "rest", libDir);
const duplication = loadGeneratedModule(libDir, "lib/crud/duplication.ts");

const prismaSample = prismaParser(path.join(SAMPLE_DBS, "schema.prisma"));
const sqlSample = (file: string, type: SqlDatabaseType) => sqlParser(path.join(SAMPLE_DBS, file), type);

/** key -> "copy" or the omit reason, plus "!" when a value is required and nothing supplies it. */
function summary(schema: PrismaSchema.ParsedSchema, model: string): Record<string, string> {
  const plan = duplication.planDuplication(schema, model);
  return Object.fromEntries(
    plan.columns.map((c: any) => [c.key, (c.copy ? "copy" : c.omitReason) + (c.needsValue ? "!" : "")]),
  );
}

describe("planDuplication on the sample schemas", () => {
  test("Prisma: keys, generated timestamps and unique values are left to the create flow", () => {
    expect(summary(prismaSample, "User")).toEqual({
      id: "primary-key",
      email: "unique!",
      name: "copy!",
      role: "copy",
      createdAt: "generated",
    });
    expect(summary(prismaSample, "Product")).toEqual({
      id: "primary-key",
      name: "copy!",
      price: "copy!",
      stock: "copy",
      status: "copy",
      sellerId: "copy!",
      categoryId: "copy!",
      createdAt: "generated",
    });
  });

  test("Prisma: list relations are never columns, and FK columns know what they reference", () => {
    const plan = duplication.planDuplication(prismaSample, "Review");
    expect(plan.columns.map((c: any) => c.key)).toEqual(["id", "productId", "authorId", "rating", "comment", "createdAt"]);
    expect(plan.columns.find((c: any) => c.key === "productId").reference).toEqual({ target: "Product", exclusive: false });
    expect(plan.columns.find((c: any) => c.key === "authorId").reference).toEqual({ target: "User", exclusive: false });
    expect(plan.compositeUniques).toEqual([["productId", "authorId"]]);
  });

  test.each([
    ["PostgreSQL", "schema.postgresql.sql", "PostgreSql" as const, "Review", "User"],
    ["SQLite", "schema.sqlite.sql", "Sqlite" as const, "Review", "User"],
  ])("%s: the same policy applies to raw SQL columns", (_label, file, type, review, user) => {
    const schema = sqlSample(file, type);
    expect(summary(schema, user)).toEqual({
      id: "primary-key",
      email: "unique!",
      name: "copy!",
      role: "copy",
      createdAt: "generated",
    });
    const plan = duplication.planDuplication(schema, review);
    expect(plan.compositeUniques).toEqual([["productId", "authorId"]]);
    expect(plan.columns.find((c: any) => c.key === "productId").reference).toEqual({ target: "Product", exclusive: false });
  });

  test("MySQL: snake_case timestamps and table-level foreign keys", () => {
    const schema = sqlSample("schema.mysql.sql", "Mysql");
    expect(summary(schema, "user")).toEqual({
      id: "primary-key",
      email: "unique!",
      name: "copy!",
      role: "copy",
      created_at: "generated",
    });
    const product = duplication.planDuplication(schema, "product");
    expect(product.columns.find((c: any) => c.key === "seller_id")).toEqual({
      key: "seller_id",
      copy: true,
      needsValue: true,
      reference: { target: "user", exclusive: false },
    });
  });

  test("an unknown model has no plan", () => {
    expect(duplication.planDuplication(prismaSample, "Nope")).toBeNull();
  });
});

describe("planDuplication edge cases", () => {
  test("Prisma: generators, @updatedAt, audit and credential fields, exclusive links and @@id", () => {
    const schema = prismaParser(
      tmpFile(
        "schema.prisma",
        `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Account {
  id           Int       @id @default(autoincrement())
  publicId     String    @default(cuid())
  slug         String
  passwordHash String
  apiToken     String?
  profile      Profile?
  createdBy    String?
  deletedAt    DateTime?
  touchedAt    DateTime  @updatedAt
  plan         String    @default("free")

  @@unique([slug])
}

model Profile {
  id        String  @id
  account   Account @relation(fields: [accountId], references: [id])
  accountId Int     @unique
  bio       String?
}

model Membership {
  teamId String
  userId String
  role   String

  @@id([teamId, userId])
}
`,
      ),
    );

    expect(summary(schema, "Account")).toEqual({
      id: "primary-key",
      publicId: "generated",
      slug: "unique!",
      passwordHash: "credential!",
      apiToken: "credential",
      createdBy: "audit",
      deletedAt: "audit",
      touchedAt: "generated",
      plan: "copy",
    });
    // A key without a default must be supplied, and a unique FK is a one-to-one link.
    expect(summary(schema, "Profile")).toEqual({ id: "primary-key!", accountId: "unique!", bio: "copy" });
    expect(duplication.planDuplication(schema, "Profile").columns[1].reference).toEqual({ target: "Account", exclusive: true });
    // A composite key is copied and has to be changed, like a composite unique.
    expect(summary(schema, "Membership")).toEqual({ teamId: "copy!", userId: "copy!", role: "copy!" });
    expect(duplication.planDuplication(schema, "Membership").compositeUniques).toEqual([["teamId", "userId"]]);
  });

  test("PostgreSQL: sequences, identity columns, named constraints and composite keys", () => {
    const schema = sqlParser(
      tmpFile(
        "schema.sql",
        `CREATE TABLE "Ticket" (
  "id" SERIAL PRIMARY KEY,
  "number" BIGSERIAL,
  "seq" INTEGER GENERATED ALWAYS AS IDENTITY,
  "token" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "region" TEXT NOT NULL,
  "title" TEXT NOT NULL DEFAULT 'untitled',
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ticket_code_region UNIQUE ("code", "region")
);

CREATE TABLE "Tag" (
  "ticketId" INTEGER NOT NULL REFERENCES "Ticket"("id"),
  "label" TEXT NOT NULL,
  PRIMARY KEY ("ticketId", "label")
);
`,
      ),
      "PostgreSql",
    );

    expect(summary(schema, "Ticket")).toEqual({
      id: "primary-key",
      number: "generated",
      seq: "generated",
      token: "generated",
      code: "copy!",
      region: "copy!",
      title: "copy",
      updated_at: "generated",
    });
    expect(duplication.planDuplication(schema, "Ticket").compositeUniques).toEqual([["code", "region"]]);
    expect(summary(schema, "Tag")).toEqual({ ticketId: "copy!", label: "copy!" });
    const tag = duplication.planDuplication(schema, "Tag");
    expect(tag.compositeUniques).toEqual([["ticketId", "label"]]);
    expect(tag.columns[0].reference).toEqual({ target: "Ticket", exclusive: false });
  });

  test("SQLite and MySQL: rowid keys, local-time defaults and UNIQUE KEY constraints", () => {
    const sqlite = sqlParser(
      tmpFile(
        "schema.sql",
        `CREATE TABLE "Note" (
  "id" INTEGER PRIMARY KEY,
  "body" TEXT NOT NULL,
  "stamp" TEXT NOT NULL DEFAULT (datetime('now'))
);
`,
      ),
      "Sqlite",
    );
    expect(summary(sqlite, "Note")).toEqual({ id: "primary-key", body: "copy!", stamp: "generated" });

    const mysql = sqlParser(
      tmpFile(
        "schema.sql",
        `CREATE TABLE \`slot\` (
  \`id\` INT AUTO_INCREMENT PRIMARY KEY,
  \`room\` VARCHAR(20) NOT NULL,
  \`starts\` DATETIME NOT NULL,
  UNIQUE KEY room_starts (\`room\`, \`starts\`)
) ENGINE=InnoDB;
`,
      ),
      "Mysql",
    );
    expect(summary(mysql, "slot")).toEqual({ id: "primary-key", room: "copy!", starts: "copy!" });
    expect(duplication.planDuplication(mysql, "slot").compositeUniques).toEqual([["room", "starts"]]);
  });

  test("works on the /api/schemas shape too (no relations or raw lines)", () => {
    const { relations: _relations, ...withoutRelations } = prismaSample;
    expect(duplication.planDuplication(withoutRelations, "Review").compositeUniques).toEqual([["productId", "authorId"]]);
  });
});
