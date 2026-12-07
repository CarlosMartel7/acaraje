/**
 * Regression (PR #21 audit, finding 6): an unexpected duplication failure sent the raw error to
 * the browser. The REST handlers answered with the driver's message, the tRPC handlers passed it
 * on as the INTERNAL_SERVER_ERROR message, and classified constraint errors quoted the database's
 * detail, which carries row values ('Key (code)=(SUMMER) already exists.'). Expected failures keep
 * their actionable messages; internal diagnostics stay in the server log.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { sqlParser } from "../../src/steps/sql-parser";
import { fakePrisma } from "../helpers/fake-prisma";
import { loadGeneratedModule, nextServerStub, TRPCErrorStub } from "../helpers/generated-module";
import { sampleSchema } from "../helpers/generated-project";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

const SECRET = "connect ECONNREFUSED 10.0.4.17:5432 (user=panel_admin)";

// "@/server/trpc/init" as generated: an unexpected error becomes INTERNAL_SERVER_ERROR.
const trpcInit = {
  internalError: (err: unknown, fallback: string) => {
    throw new TRPCErrorStub({ code: "INTERNAL_SERVER_ERROR", message: err instanceof Error && err.message ? err.message : fallback });
  },
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-dup-diagnostics-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

let logged: unknown[][];
beforeEach(() => {
  logged = [];
  jest.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    logged.push(args);
  });
});
afterEach(() => jest.restoreAllMocks());

// node:sqlite builds its errors outside Jest's sandbox, so they aren't `instanceof Error` here.
function expectLoggedServerSide() {
  expect(logged.some((args) => args.some((a: any) => typeof a?.message === "string" && a.message.includes(SECRET)))).toBe(true);
}

describe("pure SQL: a failure the workflow doesn't expect", () => {
  // A trigger standing in for any internal database failure (lost connection, disk, permissions).
  const SQL = `
CREATE TABLE "Item" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL
);
CREATE TRIGGER "item_failure" BEFORE INSERT ON "Item" BEGIN SELECT RAISE(ABORT, '${SECRET}'); END;
`;
  fs.writeFileSync(path.join(dir, "schema.sql"), SQL);
  const schema = sqlParser(path.join(dir, "schema.sql"), "Sqlite");
  const restDir = path.join(dir, "sql-rest");
  const trpcDir = path.join(dir, "sql-trpc");
  generateCRUD(schema, "pure-sql", "rest", restDir);
  generateCRUD(schema, "pure-sql", "trpc", trpcDir);
  const { recordVersion } = loadGeneratedModule(restDir, "lib/crud/duplication.ts");

  async function setup() {
    const { db, close } = createSqliteKysely(SQL.replace(/CREATE TRIGGER[^\n]*\n/, ""));
    await db.insertInto("Item").values({ name: "Lamp" }).execute();
    await db.executeQuery({ sql: `CREATE TRIGGER "item_failure" BEFORE INSERT ON "Item" BEGIN SELECT RAISE(ABORT, '${SECRET}'); END;`, parameters: [] } as any);
    const source = await db.selectFrom("Item").selectAll().executeTakeFirst();
    const stubs = { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } };
    return { close, stubs, body: { copies: 1, sourceVersion: recordVersion(source) } };
  }

  test("REST answers a generic 500 and logs the error", async () => {
    const { close, stubs, body } = await setup();
    const route = loadGeneratedModule(restDir, "app/api/crud/Item/[id]/route.ts", stubs);
    const res = await route.POST({ json: async () => body }, { params: Promise.resolve({ id: "1" }) });
    close();

    expect(res).toEqual({ status: 500, body: { error: "Failed to duplicate record" } });
    expectLoggedServerSide();
  });

  test("tRPC answers a generic INTERNAL_SERVER_ERROR and logs the error", async () => {
    const { close, stubs, body } = await setup();
    const { handlers } = loadGeneratedModule(trpcDir, "server/trpc/routers/crud/models/Item.ts", {
      ...stubs,
      "@/server/trpc/init": trpcInit,
      "@trpc/server": { TRPCError: TRPCErrorStub },
    });
    const error = await handlers.duplicate("1", body).catch((err: unknown) => err);
    close();

    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: "Failed to duplicate record" });
    expectLoggedServerSide();
  });
});

test("Prisma REST answers a generic 500 and logs the error", async () => {
  fs.writeFileSync(path.join(dir, "schema.prisma"), sampleSchema("prisma"));
  const schema = prismaParser(path.join(dir, "schema.prisma"));
  const restDir = path.join(dir, "prisma-rest");
  generateCRUD(schema, "prisma", "rest", restDir);
  const { recordVersion } = loadGeneratedModule(restDir, "lib/crud/duplication.ts");
  const prisma = fakePrisma(["product", "user", "category"]);
  prisma.tables().user.push({ id: "u1", email: "a@x.io", name: "Ana" });
  prisma.tables().category.push({ id: "c1", name: "Lighting" });
  const source = { id: "p1", name: "Lamp", price: "1", stock: 1, status: "DRAFT", sellerId: "u1", categoryId: "c1" };
  prisma.tables().product.push(source);
  prisma.hooks.beforeCreate = () => {
    throw new Error(SECRET);
  };

  const route = loadGeneratedModule(restDir, "app/api/crud/Product/[id]/route.ts", {
    "next/server": nextServerStub,
    "@/lib/prisma": { prisma },
    "@/lib/parsed-schema": { parsedSchema: schema },
  });
  const res = await route.POST({ json: async () => ({ copies: 1, sourceVersion: recordVersion(source) }) }, { params: Promise.resolve({ id: "p1" }) });

  expect(res).toEqual({ status: 500, body: { error: "Failed to duplicate record" } });
  expectLoggedServerSide();
});

describe("constraint errors name the columns, never the values", () => {
  fs.writeFileSync(path.join(dir, "sample.sql"), sampleSchema("pure-sql"));
  const sqlDir = path.join(dir, "constraint-sql");
  const sample = sqlParser(path.join(dir, "sample.sql"), "Sqlite");
  generateCRUD(sample, "pure-sql", "rest", sqlDir);
  const { describeKyselyError } = loadGeneratedModule(sqlDir, "lib/crud/kysely-duplication.ts", { "@/lib/parsed-schema": { parsedSchema: sample } });

  test.each([
    ["PostgreSQL unique", { code: "23505", detail: "Key (code)=(SUMMER) already exists." }, { kind: "unique", detail: "code" }],
    ["PostgreSQL composite unique", { code: "23505", detail: "Key (productId, authorId)=(1, 2) already exists." }, { kind: "unique", detail: "productId, authorId" }],
    ["PostgreSQL foreign key", { code: "23503", detail: 'Key (sellerId)=(42) is not present in table "User".' }, { kind: "reference", detail: "sellerId" }],
    ["MySQL unique", { errno: 1062, message: "Duplicate entry 'SUMMER' for key 'Coupon.code'" }, { kind: "unique" }],
    ["SQLite unique", { message: "UNIQUE constraint failed: Coupon.code" }, { kind: "unique", detail: "code" }],
  ])("%s", (_label, error, expected) => {
    expect(describeKyselyError(error)).toEqual(expected);
  });
});
