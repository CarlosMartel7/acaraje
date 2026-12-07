/**
 * Atomic batch duplication (lib/crud/duplicate-records.ts and its Prisma/Kysely adapters), run as
 * the generator writes it: the REST POST /api/crud/<Model>/<id> routes and the tRPC duplicate
 * handlers, against a real in-memory SQLite database (pure SQL) and a transactional in-memory
 * stand-in for Prisma.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { cleanupProjects, generatedProject, sampleSchema } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub, trpcInitStub, TRPCErrorStub } from "./helpers/generated-module";
import { fakePrisma } from "./helpers/fake-prisma";
import { createSqliteKysely } from "./helpers/sqlite-kysely";
import { typeCheckPanel } from "./helpers/type-check";

jest.setTimeout(120000);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  cleanupProjects();
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-duplicate-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

// A unique index the parser doesn't read (it only reads CREATE TABLE): the database still enforces
// it, so a batch can fail part-way through.
const SQL_SCHEMA = sampleSchema("pure-sql") + `
CREATE TABLE "Coupon" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "code" TEXT NOT NULL,
  "percent" INTEGER NOT NULL DEFAULT 10
);
CREATE UNIQUE INDEX coupon_code ON "Coupon"("code");
`;

function parseSql(text: string): PrismaSchema.ParsedSchema {
  const file = path.join(tmpDir("schema"), "schema.sql");
  fs.writeFileSync(file, text);
  return sqlParser(file, "Sqlite");
}

function parsePrisma(text: string): PrismaSchema.ParsedSchema {
  const file = path.join(tmpDir("schema"), "schema.prisma");
  fs.writeFileSync(file, text);
  return prismaParser(file);
}

const json = (body: unknown) => ({ json: async () => body }) as any;
const params = (id: unknown) => ({ params: Promise.resolve({ id: String(id) }) });

describe("pure SQL on SQLite (REST and tRPC)", () => {
  const schema = parseSql(SQL_SCHEMA);
  const restDir = tmpDir("sql-rest");
  generateCRUD(schema, "pure-sql", "rest", restDir);
  const trpcDir = tmpDir("sql-trpc");
  generateCRUD(schema, "pure-sql", "trpc", trpcDir);

  let db: any;
  let close: () => void;
  let rest: (model: string) => any;
  let trpc: (model: string) => any;
  let version: (row: Record<string, unknown>) => string;

  beforeEach(async () => {
    ({ db, close } = createSqliteKysely(SQL_SCHEMA));
    const stubs = { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } };
    rest = (model) => loadGeneratedModule(restDir, `app/api/crud/${model}/[id]/route.ts`, stubs);
    trpc = (model) =>
      loadGeneratedModule(trpcDir, `server/trpc/routers/crud/models/${model}.ts`, {
        ...stubs,
        "@/server/trpc/init": trpcInitStub,
        "@trpc/server": { TRPCError: TRPCErrorStub },
      }).handlers;
    version = loadGeneratedModule(restDir, "lib/crud/duplication.ts").recordVersion;

    await db.insertInto("User").values({ email: "ana@x.io", name: "Ana" }).execute();
    await db.insertInto("User").values({ email: "bo@x.io", name: "Bo" }).execute();
    await db.insertInto("Category").values({ name: "Lighting" }).execute();
    await db.insertInto("Product").values({ name: "Lamp", price: 19.9, stock: 4, status: "PUBLISHED", sellerId: 1, categoryId: 1 }).execute();
    await db.insertInto("Review").values({ productId: 1, authorId: 1, rating: 5, comment: "Great" }).execute();
  });
  afterEach(() => close());

  const row = (table: string, id: number) => db.selectFrom(table).selectAll().where("id", "=", id).executeTakeFirst();
  const count = async (table: string) => Number((await db.selectFrom(table).select((eb: any) => eb.fn.countAll().as("n")).executeTakeFirst()).n);
  async function duplicate(model: string, id: number, request: Record<string, unknown>) {
    const source = await row(model, id);
    return rest(model).POST(json({ copies: 1, sourceVersion: version(source), ...request }), params(id));
  }

  test("direct duplication creates every copy with its own key and leaves the source intact", async () => {
    const before = await row("Product", 1);
    const res = await duplicate("Product", 1, { copies: 3 });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ model: "Product", sourceId: "1", copies: 3, ids: [2, 3, 4] });
    for (const id of [2, 3, 4]) {
      const copy = await row("Product", id);
      expect(copy).toMatchObject({ name: "Lamp", price: 19.9, stock: 4, status: "PUBLISHED", sellerId: 1, categoryId: 1 });
      expect(typeof copy.createdAt).toBe("string");
    }
    expect(await row("Product", 1)).toEqual(before);
  });

  test("requests aren't idempotent: sending the same one again creates another batch", async () => {
    // No record of completed batches is kept (that would need a table in the project's schema), so
    // a retry after a lost response duplicates again. The panel's controls send one request per click.
    await duplicate("Product", 1, { copies: 2 });
    const again = await duplicate("Product", 1, { copies: 2 });

    expect(again.status).toBe(201);
    expect(again.body.ids).toEqual([4, 5]);
    expect(await count("Product")).toBe(5);
  });

  test("a source changed since duplication started stops the batch", async () => {
    const stale = version(await row("Product", 1));
    await db.updateTable("Product").set({ stock: 9 }).where("id", "=", 1).execute();

    const res = await rest("Product").POST(json({ copies: 1, sourceVersion: stale }), params(1));
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("This Product record changed since you started duplicating it. Start again from the updated row.");
    expect(await count("Product")).toBe(1);
  });

  test("a deleted source is reported", async () => {
    const res = await rest("Product").POST(json({ copies: 1, sourceVersion: "x" }), params(99));
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("The Product record to duplicate no longer exists");
  });

  test("Edit before applies the submitted values to every copy; generated values stay per copy", async () => {
    const values = { name: "Desk", price: 99, stock: 1, status: "DRAFT", sellerId: 2, categoryId: 1, bogus: "x" };
    const res = await duplicate("Product", 1, { copies: 2, values });

    expect(res.status).toBe(201);
    // "bogus" isn't a column of Product, so it never reaches the insert.
    expect(res.body.ids).toEqual([2, 3]);
    expect(await row("Product", 2)).toMatchObject({ name: "Desk", price: 99, stock: 1, status: "DRAFT", sellerId: 2 });
    expect(await row("Product", 3)).toMatchObject({ name: "Desk", sellerId: 2 });

    // The key is generated for every copy, so one entered by hand is ignored.
    const manualKey = await duplicate("Product", 1, { copies: 2, values: { ...values, id: 50 } });
    expect(manualKey.status).toBe(201);
    expect(manualKey.body.ids).toEqual([4, 5]);
  });

  test("a required unique value blocks direct duplication; Edit before supplies it for one copy only", async () => {
    const direct = await duplicate("User", 1, {});
    expect(direct.status).toBe(400);
    expect(direct.body.error).toBe("email is required (unique values aren't copied)");
    expect(direct.body.issues).toEqual([{ kind: "missing", columns: ["email"], message: "email is required (unique values aren't copied)" }]);

    const many = await duplicate("User", 1, { copies: 2, values: { email: "new@x.io", name: "Ana" } });
    expect(many.status).toBe(400);
    expect(many.body.error).toMatch(/reduce Copies to 1/);

    const one = await duplicate("User", 1, { values: { email: "new@x.io", name: "Ana" } });
    expect(one.status).toBe(201);
    expect(await row("User", 3)).toMatchObject({ email: "new@x.io", name: "Ana", role: "BUYER" });
  });

  test("a composite unique conflict blocks direct duplication until a value changes", async () => {
    const direct = await duplicate("Review", 1, {});
    expect(direct.status).toBe(400);
    expect(direct.body.error).toBe("productId + authorId must be unique together: change one of them");

    const edited = await duplicate("Review", 1, { values: { productId: 1, authorId: 2, rating: 3 } });
    expect(edited.status).toBe(201);
  });

  test("a reference to a missing record is rejected before anything is written", async () => {
    const res = await duplicate("Product", 1, { copies: 2, values: { name: "Desk", price: 1, sellerId: 42, categoryId: 1 } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("sellerId refers to a User that doesn't exist. Choose another one with Edit before.");
    expect(await count("Product")).toBe(1);
  });

  test("a write failing part-way through rolls the whole batch back", async () => {
    await db.insertInto("Coupon").values({ code: "SPRING" }).execute();
    // The first copy inserts, the second hits the database's unique index on code.
    const res = await duplicate("Coupon", 1, { copies: 3, values: { code: "SUMMER", percent: 20 } });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("A copy would repeat a unique value (code). Change it with Edit before, or reduce Copies to 1.");
    expect(await count("Coupon")).toBe(1);
    // Nothing was committed, so the corrected request goes through.
    const fixed = await duplicate("Coupon", 1, { copies: 1, values: { code: "SUMMER", percent: 20 } });
    expect(fixed.status).toBe(201);
  });

  test.each([
    [{ copies: 0 }, "Copies must be a whole number from 1 to 100"],
    [{ copies: 101 }, "Copies must be a whole number from 1 to 100"],
    [{ copies: 2.5 }, "Copies must be a whole number from 1 to 100"],
    [{ sourceVersion: "" }, "A duplication needs the version of the record it copies"],
    [{ values: [] }, "values must be an object of column values"],
  ])("rejects an invalid request %p", async (override, message) => {
    const res = await duplicate("Product", 1, override);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(message);
    expect(await count("Product")).toBe(1);
  });

  test("the tRPC handler runs the same workflow and reports failures with tRPC codes", async () => {
    const source = await row("Product", 1);
    const outcome = await trpc("Product").duplicate("1", { copies: 2, sourceVersion: version(source) });
    expect(outcome).toEqual({ model: "Product", sourceId: "1", copies: 2, ids: [2, 3] });

    await expect(trpc("Product").duplicate("1", { copies: 1, sourceVersion: "stale" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(trpc("User").duplicate("1", { copies: 1, sourceVersion: version(await row("User", 1)) })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "email is required (unique values aren't copied)",
    });
  });

});

describe("Prisma (REST and tRPC)", () => {
  const schema = parsePrisma(sampleSchema("prisma"));
  const restDir = tmpDir("prisma-rest");
  generateCRUD(schema, "prisma", "rest", restDir);
  const trpcDir = tmpDir("prisma-trpc");
  generateCRUD(schema, "prisma", "trpc", trpcDir);
  const { recordVersion } = loadGeneratedModule(restDir, "lib/crud/duplication.ts");

  function setup() {
    const prisma = fakePrisma(["product", "user", "category"], { user: ["email"] });
    prisma.tables().user.push({ id: "u1", email: "ana@x.io", name: "Ana", role: "SELLER" });
    prisma.tables().category.push({ id: "c1", name: "Lighting" });
    const source = { id: "p1", name: "Lamp", price: "19.90", stock: 4, status: "PUBLISHED", sellerId: "u1", categoryId: "c1", createdAt: "2026-01-01T00:00:00.000Z" };
    prisma.tables().product.push(source);
    const stubs = { "next/server": nextServerStub, "@/lib/prisma": { prisma }, "@/lib/parsed-schema": { parsedSchema: schema } };
    const route = loadGeneratedModule(restDir, "app/api/crud/Product/[id]/route.ts", stubs);
    const handlers = loadGeneratedModule(trpcDir, "server/trpc/routers/crud/models/Product.ts", {
      ...stubs,
      "@/server/trpc/init": trpcInitStub,
      "@trpc/server": { TRPCError: TRPCErrorStub },
    }).handlers;
    return { prisma, route, handlers, version: recordVersion(source) };
  }

  test("creates the batch in one interactive transaction, generating a key per copy", async () => {
    const { prisma, route, version } = setup();
    const res = await route.POST(json({ copies: 3, sourceVersion: version }), params("p1"));

    expect(res.status).toBe(201);
    expect(res.body.ids).toEqual(["id-1", "id-2", "id-3"]);
    expect(prisma.tables().product.slice(1).map((p: any) => [p.name, p.sellerId, p.categoryId])).toEqual([
      ["Lamp", "u1", "c1"],
      ["Lamp", "u1", "c1"],
      ["Lamp", "u1", "c1"],
    ]);
    expect(prisma.transactions).toEqual([{ maxWait: 10000, timeout: 60000 }]);
  });

  test("a failure part-way through leaves no copy", async () => {
    const { prisma, route, version } = setup();
    let creates = 0;
    prisma.hooks.beforeCreate = (name: string) => {
      if (name === "product" && ++creates === 2) throw new Error("connection lost");
    };
    const log = jest.spyOn(console, "error").mockImplementation(() => {});

    const res = await route.POST(json({ copies: 3, sourceVersion: version }), params("p1"));
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("Failed to duplicate record");
    expect(log).toHaveBeenCalledWith("Failed to duplicate record", expect.objectContaining({ message: "connection lost" }));
    log.mockRestore();
    expect(prisma.tables().product).toHaveLength(1);
  });

  test("an invalid reference is rejected, and tRPC reports it as BAD_REQUEST", async () => {
    const { prisma, handlers, version } = setup();
    await expect(
      handlers.duplicate("p1", { copies: 1, sourceVersion: version, values: { name: "Desk", price: "1", sellerId: "ghost", categoryId: "c1" } }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: "sellerId refers to a User that doesn't exist. Choose another one with Edit before." });
    expect(prisma.tables().product).toHaveLength(1);
  });
});

describe("generated panels with duplication type-check", () => {
  test.each([
    ["prisma", "rest"],
    ["prisma", "trpc"],
    ["pure-sql", "rest"],
    ["pure-sql", "trpc"],
  ] as const)("%s + %s", (orm, api) => {
    const dir = generatedProject({ orm, api });
    expect(typeCheckPanel(dir)).toBe("");
  });
});
