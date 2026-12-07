/**
 * Data Import's row validation (lib/import/validate.ts) on both adapters: the generated pure-SQL
 * store against a real in-memory SQLite database, and the generated Prisma store against Prisma
 * delegates that answer the queries it builds. Covers defaults, nulls, invalid values, missing
 * required values, relations by key and by a unique column, duplicates within the file and
 * against existing records, and that previewing writes nothing.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

const SAMPLE_DBS = path.join(__dirname, "sampleDBs");
const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function generate(schema: PrismaSchema.ParsedSchema, orm: "prisma" | "pure-sql"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-validate-"));
  tmpDirs.push(dir);
  generateCRUD(schema, orm, "rest", dir);
  return dir;
}

/** What a scenario needs from an adapter: its generated app, schema, and stubs wiring the database. */
interface Adapter {
  appDir: string;
  schema: PrismaSchema.ParsedSchema;
  stubs: Record<string, unknown>;
  ids: { ada: unknown; books: unknown; product: unknown; missingCategory: string };
}

function validator(adapter: Adapter) {
  const stubs = { "@/lib/parsed-schema": { parsedSchema: adapter.schema }, ...adapter.stubs };
  const { validateImport } = loadGeneratedModule(adapter.appDir, "lib/import/validate.ts", stubs);
  const { importReader } = loadGeneratedModule(adapter.appDir, "lib/import/store.ts", stubs);
  const { importSchema } = loadGeneratedModule(adapter.appDir, "lib/import/import-schema.ts", stubs);
  const { parseImportFile } = loadGeneratedModule(adapter.appDir, "lib/import/parse.ts", stubs);
  const { suggestMappings } = loadGeneratedModule(adapter.appDir, "lib/import/mapping.ts", stubs);

  return async (model: string, fileName: string, text: string, mappings?: unknown[]) => {
    const file = parseImportFile(fileName, new TextEncoder().encode(text), { maxBytes: 1 << 21, maxRows: 10000 });
    return validateImport({
      file,
      mappings: mappings ?? suggestMappings(file.columns, importSchema.models[model]),
      model,
      schema: importSchema,
      reader: importReader,
    });
  };
}

const issuesOf = (result: any, row: number) => result.rejected.find((r: any) => r.number === row)?.issues ?? [];
const messages = (result: any, row: number) => issuesOf(result, row).map((i: any) => i.message);

function scenarios(name: string, makeAdapter: () => Adapter) {
  describe(name, () => {
    const adapter = makeAdapter();
    const validate = validator(adapter);
    const { ada, books, product, missingCategory } = adapter.ids;

    test("valid rows keep their values; a left-out column is omitted so its default applies", async () => {
      const result = await validate("User", "users.csv", "email,name\njoan@example.com,Joan\nalan@example.com,Alan\n");

      expect(result.rejected).toEqual([]);
      expect(result.missingRequired).toEqual([]);
      expect(result.valid).toEqual([
        { number: 2, data: { email: "joan@example.com", name: "Joan" } },
        { number: 3, data: { email: "alan@example.com", name: "Alan" } },
      ]);
    });

    test("the primary key column of a file never reaches the data", async () => {
      const result = await validate("User", "users.csv", "id,email,name\n999,joan@example.com,Joan\n");
      expect(result.valid[0].data).toEqual({ email: "joan@example.com", name: "Joan" });
    });

    test("invalid values and enum values are rejected with the field and the reason", async () => {
      const result = await validate("User", "users.csv", "email,name,role\njoan@example.com,Joan,OWNER\n");
      expect(result.rejected).toEqual([
        { number: 2, issues: [{ field: "role", column: "role", message: '"OWNER" isn\'t one of ADMIN, SELLER, BUYER' }] },
      ]);
    });

    test("a required value that is blank, null, or not mapped is reported", async () => {
      const blank = await validate("User", "users.csv", "email,name\njoan@example.com,\n");
      expect(issuesOf(blank, 2)).toEqual([{ field: "name", message: "Name needs a value" }]);

      const nul = await validate("User", "users.json", '[{"email":"joan@example.com","name":null}]');
      expect(issuesOf(nul, 1)).toEqual([{ field: "name", column: "name", message: "null isn't allowed: the column requires a value" }]);

      const unmapped = await validate("User", "users.csv", "email\njoan@example.com\n");
      expect(unmapped.missingRequired).toEqual(["name"]);
      expect(messages(unmapped, 2)).toEqual(["Name needs a value, and no file column is mapped to it"]);
    });

    test("every row sharing a unique value within the file is rejected, and so is one an existing record has", async () => {
      const result = await validate(
        "User",
        "users.csv",
        "email,name\nsame@example.com,A\nother@example.com,B\nsame@example.com,C\nada@example.com,Ada again\n",
      );

      expect(result.valid.map((r: any) => r.number)).toEqual([3]);
      expect(messages(result, 2)).toEqual(['Email "same@example.com" is also in rows 4 of this file']);
      expect(messages(result, 4)).toEqual(['Email "same@example.com" is also in rows 2 of this file']);
      expect(messages(result, 5)).toEqual(['Email "ada@example.com" already exists']);
      expect(issuesOf(result, 5)[0].field).toBe("email");
    });

    test("foreign keys resolve by a unique column of the related model, or must point to an existing record", async () => {
      const mappings = [
        { column: "name", target: { field: "name" } },
        { column: "price", target: { field: "price" } },
        { column: "seller", target: { field: "sellerId", via: "email" } },
        { column: "category", target: { field: "categoryId" } },
      ];
      const result = await validate(
        "Product",
        "products.csv",
        `name,price,seller,category\nLamp,10.50,ada@example.com,${books}\nDesk,99,nobody@example.com,${books}\nChair,5,ada@example.com,${missingCategory}\n`,
        mappings,
      );

      expect(result.valid).toEqual([{ number: 2, data: { name: "Lamp", price: "10.50", sellerId: ada, categoryId: books } }]);
      expect(issuesOf(result, 3)).toEqual([
        { field: "sellerId", column: "seller", message: 'No User has email "nobody@example.com"' },
      ]);
      expect(issuesOf(result, 4)).toEqual([
        { field: "categoryId", column: "category", message: `No Category has id "${missingCategory}"` },
      ]);
    });

    test("composite unique constraints are checked within the file and against existing records", async () => {
      const mappings = [
        { column: "product", target: { field: "productId" } },
        { column: "author", target: { field: "authorId", via: "email" } },
        { column: "rating", target: { field: "rating" } },
        { column: "comment", target: { field: "comment" } },
      ];
      const file = JSON.stringify([
        { product: product, author: "ada@example.com", rating: 5, comment: null },
        { product: product, author: "grace@example.com", rating: 4 },
        { product: product, author: "grace@example.com", rating: 3 },
      ]);
      const result = await validate("Review", "reviews.json", file, mappings);

      expect(messages(result, 1)).toEqual([expect.stringMatching(/^Product id \+ Author id ".+" already exists$/)]);
      expect(messages(result, 2)).toEqual([expect.stringMatching(/is also in records 3 of this file$/)]);
      expect(messages(result, 3)).toEqual([expect.stringMatching(/is also in records 2 of this file$/)]);
    });

    test("explicit JSON null is kept for a nullable column", async () => {
      const mappings = [
        { column: "product", target: { field: "productId" } },
        { column: "author", target: { field: "authorId", via: "email" } },
        { column: "rating", target: { field: "rating" } },
        { column: "comment", target: { field: "comment" } },
      ];
      const result = await validate("Review", "r.json", JSON.stringify([{ product, author: "grace@example.com", rating: 5, comment: null }]), mappings);
      expect(result.rejected).toEqual([]);
      expect(result.valid[0].data.comment).toBeNull();
    });

    test("JSON numbers reach a Decimal column with every digit the file wrote, and other columns as numbers", async () => {
      const mappings = [
        { column: "name", target: { field: "name" } },
        { column: "price", target: { field: "price" } },
        { column: "stock", target: { field: "stock" } },
        { column: "seller", target: { field: "sellerId" } },
        { column: "category", target: { field: "categoryId" } },
      ];
      const record = (price: string, stock: string) =>
        `{"name":"Lamp","price":${price},"stock":${stock},"seller":${JSON.stringify(ada)},"category":${JSON.stringify(books)}}`;
      const text = `[${record("9007199254740993.01", "1e1")},${record("10.50", "3")},${record("-0.5", "0")}]`;

      const result = await validate("Product", "p.json", text, mappings);

      expect(result.rejected).toEqual([]);
      expect(result.valid.map((row: any) => [row.data.price, row.data.stock])).toEqual([
        ["9007199254740993.01", 10],
        ["10.50", 3],
        ["-0.5", 0],
      ]);
    });
  });
}

const sqliteText = fs.readFileSync(path.join(SAMPLE_DBS, "schema.sqlite.sql"), "utf-8");
const sqliteSchema = sqlParser(path.join(SAMPLE_DBS, "schema.sqlite.sql"), "Sqlite");
const sqliteApp = generate(sqliteSchema, "pure-sql");

function seededSqlite() {
  const handle = createSqliteKysely(
    sqliteText +
      `
INSERT INTO "User" ("email", "name") VALUES ('ada@example.com', 'Ada'), ('grace@example.com', 'Grace');
INSERT INTO "Category" ("name") VALUES ('Books');
INSERT INTO "Product" ("name", "price", "sellerId", "categoryId") VALUES ('Lamp', 10, 1, 1);
INSERT INTO "Review" ("productId", "authorId", "rating") VALUES (1, 1, 5);
`,
  );
  return handle;
}

const sqlite = seededSqlite();
afterAll(() => sqlite.close());

scenarios("pure-SQL (SQLite)", () => ({
  appDir: sqliteApp,
  schema: sqliteSchema,
  stubs: { "@/lib/db": { db: sqlite.db } },
  ids: { ada: 1, books: 1, product: 1, missingCategory: "99" },
}));

// Prisma: the sample schema's uuid() keys, and delegates that answer the generated queries.
const U_ADA = "11111111-1111-4111-8111-111111111111";
const U_GRACE = "22222222-2222-4222-8222-222222222222";
const C_BOOKS = "33333333-3333-4333-8333-333333333333";
const P_LAMP = "44444444-4444-4444-8444-444444444444";
const prismaSchema = prismaParser(path.join(SAMPLE_DBS, "schema.prisma"));
const prismaApp = generate(prismaSchema, "prisma");

function readOnlyDelegate(rows: Record<string, unknown>[]) {
  const matches = (row: Record<string, unknown>, where: Record<string, any>): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (key === "OR") return (cond as any[]).some((w) => matches(row, w));
      if (cond && typeof cond === "object" && "in" in cond) return cond.in.some((v: unknown) => String(v) === String(row[key]));
      return String(cond) === String(row[key]);
    });
  return {
    findMany: async ({ where, select }: any) =>
      rows.filter((row) => matches(row, where)).map((row) => Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]))),
  };
}

const prismaClient = {
  user: readOnlyDelegate([
    { id: U_ADA, email: "ada@example.com" },
    { id: U_GRACE, email: "grace@example.com" },
  ]),
  category: readOnlyDelegate([{ id: C_BOOKS, name: "Books" }]),
  product: readOnlyDelegate([{ id: P_LAMP, name: "Lamp" }]),
  review: readOnlyDelegate([{ id: "r1", productId: P_LAMP, authorId: U_ADA }]),
};

scenarios("Prisma", () => ({
  appDir: prismaApp,
  schema: prismaSchema,
  stubs: { "@/lib/prisma": { prisma: prismaClient }, "@prisma/client": { Prisma: { DbNull: Symbol("DbNull") } } },
  ids: { ada: U_ADA, books: C_BOOKS, product: P_LAMP, missingCategory: "99999999-9999-4999-8999-999999999999" },
}));

test("Prisma: a String foreign key to a uuid() key refuses an abbreviated UUID before looking it up", async () => {
  const validate = validator({
    appDir: prismaApp,
    schema: prismaSchema,
    stubs: { "@/lib/prisma": { prisma: prismaClient }, "@prisma/client": { Prisma: { DbNull: Symbol("DbNull") } } },
    ids: {} as any,
  });
  const result = await validate("Product", "p.csv", "name,price,sellerId,categoryId\nLamp,1,1111,3333\n");
  expect(issuesOf(result, 2)).toEqual([
    { field: "sellerId", column: "sellerId", message: '"1111" isn\'t a full UUID' },
    { field: "categoryId", column: "categoryId", message: '"3333" isn\'t a full UUID' },
  ]);
});

test("previewing through the route validates every row and writes nothing", async () => {
  const handle = seededSqlite();
  const route = loadGeneratedModule(sqliteApp, "app/api/import/[model]/preview/route.ts", {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: sqliteSchema },
    "@/lib/auth/require-auth": { requireAuthResponse: async () => ({ session: { username: "admin" } }) },
    "@/lib/db": { db: handle.db },
  });
  const tables = async () =>
    (await handle.db.selectFrom("sqlite_master").select("name").where("type", "=", "table").execute()).map((r: any) => r.name).sort();
  const countUsers = async () => {
    const row: any = await handle.db.selectFrom("User").select((eb: any) => eb.fn.countAll().as("n")).executeTakeFirst();
    return Number(row.n);
  };
  const tablesBefore = await tables();

  const form = new FormData();
  form.set("file", new File(["email,name\nnew@example.com,New\nada@example.com,Dup\n,Nameless\n"], "users.csv"));
  const res = await route.POST(new Request("http://localhost/x", { method: "POST", body: form }), { params: Promise.resolve({ model: "User" }) });

  expect(res.status).toBe(200);
  // Counts, the valid rows' numbers and the rejected rows: the valid rows' values stay on the server.
  expect(res.body.validation).toEqual({
    validCount: 1,
    validRows: [2],
    rejectedCount: 2,
    rejected: [
      { number: 3, issues: [{ field: "email", message: 'Email "ada@example.com" already exists' }] },
      { number: 4, issues: [{ field: "email", message: "Email needs a value" }] },
    ],
    missingRequired: [],
  });
  expect(await countUsers()).toBe(2);
  expect(await tables()).toEqual(tablesBefore);
  handle.close();
});
