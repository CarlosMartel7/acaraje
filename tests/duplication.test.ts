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
    expect(plan.columns.find((c: any) => c.key === "productId").reference).toEqual({ target: "Product", targetColumn: "id", exclusive: false });
    expect(plan.columns.find((c: any) => c.key === "authorId").reference).toEqual({ target: "User", targetColumn: "id", exclusive: false });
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
    expect(plan.columns.find((c: any) => c.key === "productId").reference).toEqual({ target: "Product", targetColumn: "id", exclusive: false });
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
      editable: true,
      needsValue: true,
      nullable: false,
      unique: false,
      reference: { target: "user", targetColumn: "id", exclusive: false },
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
    expect(duplication.planDuplication(schema, "Profile").columns[1].reference).toEqual({ target: "Account", targetColumn: "id", exclusive: true });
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
    expect(tag.columns[0].reference).toEqual({ target: "Ticket", targetColumn: "id", exclusive: false });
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

describe("copies", () => {
  test.each([1, 2, 100, "1", " 7 "])("accepts %p", (raw) => {
    expect(duplication.parseCopies(raw)).toEqual({ ok: true, value: Number(raw) });
  });

  test.each([0, 101, -1, 1.5, "", "abc", "2.5", null, undefined, NaN])("rejects %p", (raw) => {
    expect(duplication.parseCopies(raw)).toEqual({ ok: false, error: "Copies must be a whole number from 1 to 100" });
  });
});

describe("prefill", () => {
  const product = duplication.planDuplication(prismaSample, "Product");
  const source = {
    id: "p1",
    name: "Lamp",
    price: "19.90",
    stock: 4,
    status: "PUBLISHED",
    sellerId: "u1",
    categoryId: "c1",
    createdAt: "2026-01-02T03:04:05.000Z",
  };

  test("copies ordinary values and shareable references, never keys or generated values", () => {
    expect(duplication.buildDuplicatePrefill(product, source)).toEqual({
      name: "Lamp",
      price: "19.90",
      stock: 4,
      status: "PUBLISHED",
      sellerId: "u1",
      categoryId: "c1",
    });
  });

  test("copies an explicit NULL as it is, and leaves absent values to the create flow", () => {
    const review = duplication.planDuplication(prismaSample, "Review");
    expect(duplication.buildDuplicatePrefill(review, { id: "r1", productId: "p1", authorId: "u1", rating: 5, comment: null })).toEqual({
      productId: "p1",
      authorId: "u1",
      rating: 5,
      comment: null,
    });
    expect(duplication.buildDuplicatePrefill(review, { id: "r1", productId: "p1", authorId: "u1", rating: 5 })).not.toHaveProperty("comment");
  });

  test("a request can only write the plan's columns", () => {
    expect(duplication.pickDuplicateColumns(product, { name: "Desk", createdAt: "x", bogus: 1, stock: "" })).toEqual({
      name: "Desk",
      stock: "",
    });
    // createdAt is generated for every copy, so an edited value is ignored like an unknown column.
  });
});

describe("issues", () => {
  const user = duplication.planDuplication(prismaSample, "User");
  const review = duplication.planDuplication(prismaSample, "Review");
  const reviewSource = { id: "r1", productId: "p1", authorId: "u1", rating: 5, comment: "ok" };

  test("a required unique value blocks direct duplication, explained", () => {
    expect(duplication.directDuplicationIssues(user, { id: "u1", email: "a@b.c", name: "Ana", role: "BUYER" }, 1)).toEqual([
      { kind: "missing", columns: ["email"], message: "email is required (unique values aren't copied)" },
    ]);
  });

  test("an edited batch with the value filled in has no issue", () => {
    expect(duplication.duplicationIssues(user, { email: "new@b.c", name: "Ana" }, 1)).toEqual([]);
  });

  test("a composite unique constraint that repeats the source conflicts until one value changes", () => {
    expect(duplication.directDuplicationIssues(review, reviewSource, 1)).toEqual([
      { kind: "composite", columns: ["productId", "authorId"], message: "productId + authorId must be unique together: change one of them" },
    ]);
    expect(duplication.duplicationIssues(review, { productId: "p1", authorId: "u2", rating: 5 }, 1, reviewSource)).toEqual([]);
    // Form values are strings; a numeric SQL id still counts as the same value.
    expect(
      duplication.duplicationIssues(review, { productId: "7", authorId: "9", rating: "5" }, 1, { id: 1, productId: 7, authorId: 9, rating: 5 }),
    ).toHaveLength(1);
  });

  test("an empty composite value never collides", () => {
    expect(duplication.duplicationIssues(review, { productId: "p1", rating: 5 }, 1, reviewSource)).toEqual([
      { kind: "missing", columns: ["authorId"], message: "authorId is required" },
    ]);
  });

  test("several copies can't share a manually assigned unique value", () => {
    expect(duplication.duplicationIssues(user, { email: "new@b.c", name: "Ana" }, 3)).toEqual([
      { kind: "repeat", columns: ["email"], message: "email is unique, so 3 copies can't share one value: reduce Copies to 1" },
    ]);
    expect(duplication.duplicationIssues(review, { productId: "p1", authorId: "u2", rating: 5 }, 2, reviewSource)).toEqual([
      {
        kind: "repeat",
        columns: ["productId", "authorId"],
        message: "productId + authorId must be unique together, so 2 copies can't share them: reduce Copies to 1",
      },
    ]);
  });

  test("unique values the create flow generates allow any number of copies", () => {
    const product = duplication.planDuplication(prismaSample, "Product");
    const source = { id: "p1", name: "Lamp", price: "1", stock: 1, status: "DRAFT", sellerId: "u", categoryId: "c" };
    expect(duplication.directDuplicationIssues(product, source, 100)).toEqual([]);
  });

  test("a manually entered primary key is unique too", () => {
    const schema = prismaParser(tmpFile("schema.prisma", `model Code {\n  id    String @id\n  label String\n}\n`));
    const plan = duplication.planDuplication(schema, "Code");
    expect(duplication.directDuplicationIssues(plan, { id: "A", label: "x" }, 1)).toEqual([
      { kind: "missing", columns: ["id"], message: "id is required (the primary key isn't copied)" },
    ]);
    expect(duplication.duplicationIssues(plan, { id: "B", label: "x" }, 2).map((i: any) => i.kind)).toEqual(["repeat"]);
  });
});

describe("recordVersion", () => {
  test("the server's row and the browser's JSON copy of it agree", () => {
    const serverRow = { id: 1n, when: new Date("2026-03-04T05:06:07.000Z"), price: { toJSON: () => "9.50" }, name: "a", data: { b: 1, a: [2] } };
    const browserRow = JSON.parse(JSON.stringify({ name: "a", data: { a: [2], b: 1 }, price: "9.50", when: "2026-03-04T05:06:07.000Z", id: "1" }));
    expect(duplication.recordVersion(serverRow)).toBe(duplication.recordVersion(browserRow));
  });

  test("any changed value changes the version", () => {
    const base = { id: "p1", name: "Lamp", stock: 4 };
    const v = duplication.recordVersion(base);
    expect(duplication.recordVersion({ ...base, stock: 5 })).not.toBe(v);
    expect(duplication.recordVersion({ ...base, name: "Lamp " })).not.toBe(v);
    expect(duplication.recordVersion({ ...base, extra: null })).not.toBe(v);
  });
});
