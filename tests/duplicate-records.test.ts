/**
 * Atomic batch duplication (lib/crud/duplicate-records.ts and its Prisma/Kysely adapters), run as
 * the generator writes it: the REST POST /api/crud/<Model>/<id> routes and the tRPC duplicate
 * handlers, against a real in-memory SQLite database (pure SQL) and a transactional in-memory
 * stand-in for Prisma.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { findDuplicationLedger, generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { cleanupProjects, generatedProject, sampleSchema } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub, trpcInitStub, TRPCErrorStub } from "./helpers/generated-module";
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

const SQL_LEDGER = `
CREATE TABLE "AcarajeDuplications" (
  "confirmation" TEXT PRIMARY KEY,
  "model" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "createdAt" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`;

const PRISMA_LEDGER = `
model AcarajeDuplication {
  confirmation String   @id
  model        String
  sourceId     String
  outcome      String
  createdAt    DateTime @default(now())

  @@map("AcarajeDuplications")
}
`;

// A unique index the parser doesn't read (it only reads CREATE TABLE): the database still enforces
// it, so a batch can fail part-way through.
const SQL_SCHEMA = sampleSchema("pure-sql") + SQL_LEDGER + `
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

describe("the duplication ledger", () => {
  test("is found by its table name, with the columns the README declares", () => {
    expect(findDuplicationLedger(parsePrisma(sampleSchema("prisma") + PRISMA_LEDGER))?.name).toBe("AcarajeDuplication");
    expect(findDuplicationLedger(parseSql(sampleSchema("pure-sql") + SQL_LEDGER))?.name).toBe("AcarajeDuplications");
  });

  test("is ignored when missing or shaped differently", () => {
    expect(findDuplicationLedger(parsePrisma(sampleSchema("prisma")))).toBeNull();
    expect(findDuplicationLedger(parseSql(sampleSchema("pure-sql") + SQL_LEDGER.replace('"outcome"', '"result"')))).toBeNull();
    expect(findDuplicationLedger(parseSql(sampleSchema("pure-sql") + SQL_LEDGER.replace(" PRIMARY KEY", "")))).toBeNull();
  });

  test("the panel's own check agrees with the generator's, so Duplicate is enabled exactly when it works", () => {
    const dir = tmpDir("ledger-parity");
    generateCRUD(parseSql(SQL_SCHEMA), "pure-sql", "rest", dir);
    const { duplicationLedgerModel } = loadGeneratedModule(dir, "lib/crud/duplication.ts");
    const schemas = [
      parsePrisma(sampleSchema("prisma") + PRISMA_LEDGER),
      parsePrisma(sampleSchema("prisma")),
      parseSql(sampleSchema("pure-sql") + SQL_LEDGER),
      parseSql(sampleSchema("pure-sql") + SQL_LEDGER.replace('"outcome"', '"result"')),
      parseSql(sampleSchema("pure-sql") + SQL_LEDGER.replace(" PRIMARY KEY", "")),
    ];
    for (const schema of schemas) {
      expect(duplicationLedgerModel(schema)).toBe(findDuplicationLedger(schema)?.name ?? null);
    }
  });
});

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
    return rest(model).POST(json({ confirmation: "c-1", copies: 1, sourceVersion: version(source), ...request }), params(id));
  }

  test("direct duplication creates every copy with its own key and leaves the source intact", async () => {
    const before = await row("Product", 1);
    const res = await duplicate("Product", 1, { copies: 3 });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ model: "Product", sourceId: "1", copies: 3, ids: [2, 3, 4], replayed: false });
    for (const id of [2, 3, 4]) {
      const copy = await row("Product", id);
      expect(copy).toMatchObject({ name: "Lamp", price: 19.9, stock: 4, status: "PUBLISHED", sellerId: 1, categoryId: 1 });
      expect(typeof copy.createdAt).toBe("string");
    }
    expect(await row("Product", 1)).toEqual(before);
    expect(await db.selectFrom("AcarajeDuplications").selectAll().execute()).toEqual([
      expect.objectContaining({ confirmation: "c-1", model: "Product", sourceId: "1" }),
    ]);
  });

  test("retrying a committed confirmation returns its outcome and creates nothing", async () => {
    const first = await duplicate("Product", 1, { copies: 2 });
    // The response was lost; the browser sends the same confirmation again (even with other copies).
    const retry = await duplicate("Product", 1, { copies: 5 });

    expect(retry.status).toBe(200);
    expect(retry.body).toEqual({ ...first.body, replayed: true });
    expect(await count("Product")).toBe(3);
  });

  test("simultaneous requests for the same confirmation produce one batch", async () => {
    const source = await row("Product", 1);
    const body = { confirmation: "same", copies: 2, sourceVersion: version(source) };
    const results = await Promise.all([1, 2, 3].map(() => rest("Product").POST(json(body), params(1))));

    expect(await count("Product")).toBe(3);
    expect(new Set(results.map((r: any) => JSON.stringify(r.body.ids)))).toEqual(new Set([JSON.stringify([2, 3])]));
    expect(results.filter((r: any) => !r.body.replayed)).toHaveLength(1);
  });

  test("a confirmation can't be reused for another record", async () => {
    await duplicate("Product", 1, {});
    const other = await duplicate("Product", 2, {});
    expect(other.status).toBe(409);
    expect(other.body.error).toMatch(/already used for another duplication/);
  });

  test("a source changed since duplication started stops the batch", async () => {
    const stale = version(await row("Product", 1));
    await db.updateTable("Product").set({ stock: 9 }).where("id", "=", 1).execute();

    const res = await rest("Product").POST(json({ confirmation: "c", copies: 1, sourceVersion: stale }), params(1));
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("This Product record changed since you started duplicating it. Start again from the updated row.");
    expect(await count("Product")).toBe(1);
  });

  test("a deleted source is reported", async () => {
    const res = await rest("Product").POST(json({ confirmation: "c", copies: 1, sourceVersion: "x" }), params(99));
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

    // A key entered by hand is applied like in the create form, so it can only go to one copy.
    const manualKey = await duplicate("Product", 1, { confirmation: "c-2", copies: 2, values: { ...values, id: 50 } });
    expect(manualKey.status).toBe(400);
    expect(manualKey.body.error).toBe("id is unique, so 2 copies can't share one value: reduce Copies to 1");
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
    expect(res.body.error).toBe("A copy would repeat a unique value (Coupon.code). Change it with Edit before, or reduce Copies to 1.");
    expect(await count("Coupon")).toBe(1);
    expect(await count("AcarajeDuplications")).toBe(0);
    // Nothing was committed, so the same confirmation can still go through once fixed.
    const fixed = await duplicate("Coupon", 1, { copies: 1, values: { code: "SUMMER", percent: 20 } });
    expect(fixed.status).toBe(201);
  });

  test.each([
    [{ copies: 0 }, "Copies must be a whole number from 1 to 100"],
    [{ copies: 101 }, "Copies must be a whole number from 1 to 100"],
    [{ copies: 2.5 }, "Copies must be a whole number from 1 to 100"],
    [{ confirmation: "" }, "A duplication needs a confirmation id (at most 100 characters)"],
    [{ sourceVersion: "" }, "A duplication needs the version of the record it copies"],
    [{ values: [] }, "values must be an object of column values"],
  ])("rejects an invalid request %p", async (override, message) => {
    const res = await duplicate("Product", 1, override);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(message);
    expect(await count("Product")).toBe(1);
  });

  test("the ledger itself can't be duplicated", async () => {
    await duplicate("Product", 1, {});
    const res = await rest("AcarajeDuplications").POST(json({ confirmation: "x", copies: 1, sourceVersion: "v" }), params("c-1"));
    expect(res.status).toBe(400);
  });

  test("the tRPC handler runs the same workflow and reports failures with tRPC codes", async () => {
    const source = await row("Product", 1);
    const outcome = await trpc("Product").duplicate("1", { confirmation: "t-1", copies: 2, sourceVersion: version(source) });
    expect(outcome).toEqual({ model: "Product", sourceId: "1", copies: 2, ids: [2, 3], replayed: false });

    await expect(trpc("Product").duplicate("1", { confirmation: "t-2", copies: 1, sourceVersion: "stale" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(trpc("User").duplicate("1", { confirmation: "t-3", copies: 1, sourceVersion: version(await row("User", 1)) })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "email is required (unique values aren't copied)",
    });
  });

  test("without the ledger table, duplication explains the setup and creates nothing", async () => {
    const noLedger = parseSql(sampleSchema("pure-sql"));
    const dir = tmpDir("sql-no-ledger");
    generateCRUD(noLedger, "pure-sql", "rest", dir);
    const route = loadGeneratedModule(dir, "app/api/crud/Product/[id]/route.ts", {
      "next/server": nextServerStub,
      "@/lib/db": { db },
      "@/lib/parsed-schema": { parsedSchema: noLedger },
    });

    const res = await route.POST(json({ confirmation: "c", copies: 1, sourceVersion: version(await row("Product", 1)) }), params(1));
    expect(res.status).toBe(412);
    expect(res.body.error).toMatch(/^Duplication needs the AcarajeDuplications table/);
    expect(await count("Product")).toBe(1);
  });
});

/**
 * Just enough of a PrismaClient for the duplication workflow: delegates over in-memory tables with
 * uuid() keys, @unique enforcement (P2002), and interactive transactions that roll back on error.
 */
function fakePrisma(uniques: Record<string, string[]> = {}) {
  const tables: Record<string, any[]> = { product: [], user: [], category: [], acarajeDuplication: [] };
  let nextId = 1;
  const hooks: { beforeCreate?: (delegate: string, data: any) => void } = {};
  const transactions: any[] = [];

  const matches = (row: any, where: any) => Object.entries(where).every(([k, v]) => row[k] === v);
  const delegate = (name: string, db: () => Record<string, any[]>) => ({
    findUnique: async ({ where }: any) => db()[name].find((r) => matches(r, where)) ?? null,
    findFirst: async ({ where }: any) => db()[name].find((r) => matches(r, where)) ?? null,
    create: async ({ data }: any) => {
      hooks.beforeCreate?.(name, data);
      const record = name === "acarajeDuplication" ? { createdAt: new Date(), ...data } : { id: `id-${nextId++}`, createdAt: new Date(), ...data };
      for (const key of [...(uniques[name] ?? []), ...(name === "acarajeDuplication" ? ["confirmation"] : [])]) {
        // Like a unique index, this sees the transaction's own rows and rows other requests committed.
        if ([...db()[name], ...tables[name]].some((r) => r[key] === record[key])) {
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { target: [key] } });
        }
      }
      db()[name].push(record);
      return record;
    },
  });

  const client: any = {
    tables: () => tables,
    hooks,
    transactions,
    $transaction: async (work: (tx: any) => Promise<any>, options: any) => {
      transactions.push(options);
      // Writes go to a working copy that only replaces the committed tables if the work succeeds.
      const working = JSON.parse(JSON.stringify(tables));
      const tx: any = {};
      for (const name of Object.keys(tables)) tx[name] = delegate(name, () => working);
      const result = await work(tx);
      for (const name of Object.keys(tables)) {
        tables[name] = [...tables[name], ...working[name].filter((r: any) => !tables[name].some((c: any) => JSON.stringify(c) === JSON.stringify(r)))];
      }
      return result;
    },
  };
  for (const name of Object.keys(tables)) client[name] = delegate(name, () => tables);
  return client;
}

describe("Prisma (REST and tRPC)", () => {
  const schema = parsePrisma(sampleSchema("prisma") + PRISMA_LEDGER);
  const restDir = tmpDir("prisma-rest");
  generateCRUD(schema, "prisma", "rest", restDir);
  const trpcDir = tmpDir("prisma-trpc");
  generateCRUD(schema, "prisma", "trpc", trpcDir);
  const { recordVersion } = loadGeneratedModule(restDir, "lib/crud/duplication.ts");

  function setup() {
    const prisma = fakePrisma({ user: ["email"] });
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
    const res = await route.POST(json({ confirmation: "c", copies: 3, sourceVersion: version }), params("p1"));

    expect(res.status).toBe(201);
    expect(res.body.ids).toEqual(["id-1", "id-2", "id-3"]);
    expect(prisma.tables().product.slice(1).map((p: any) => [p.name, p.sellerId, p.categoryId])).toEqual([
      ["Lamp", "u1", "c1"],
      ["Lamp", "u1", "c1"],
      ["Lamp", "u1", "c1"],
    ]);
    expect(prisma.tables().acarajeDuplication).toHaveLength(1);
    expect(prisma.transactions).toEqual([{ maxWait: 10000, timeout: 60000 }]);
  });

  test("a failure part-way through leaves no copy and no recorded outcome", async () => {
    const { prisma, route, version } = setup();
    let creates = 0;
    prisma.hooks.beforeCreate = (name: string) => {
      if (name === "product" && ++creates === 2) throw new Error("connection lost");
    };

    const res = await route.POST(json({ confirmation: "c", copies: 3, sourceVersion: version }), params("p1"));
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("connection lost");
    expect(prisma.tables().product).toHaveLength(1);
    expect(prisma.tables().acarajeDuplication).toHaveLength(0);
  });

  test("losing the race to a concurrent commit of the same confirmation returns that commit's outcome", async () => {
    const { prisma, route, version } = setup();
    // Another request commits the same confirmation while this one is still inside its transaction.
    prisma.hooks.beforeCreate = (name: string) => {
      if (name !== "acarajeDuplication") return;
      prisma.hooks.beforeCreate = undefined;
      prisma.tables().acarajeDuplication.push({
        confirmation: "c",
        model: "Product",
        sourceId: "p1",
        outcome: JSON.stringify({ model: "Product", sourceId: "p1", copies: 1, ids: ["winner"] }),
      });
    };

    const res = await route.POST(json({ confirmation: "c", copies: 1, sourceVersion: version }), params("p1"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ model: "Product", sourceId: "p1", copies: 1, ids: ["winner"], replayed: true });
    expect(prisma.tables().product).toHaveLength(1);
  });

  test("an invalid reference is rejected, and tRPC reports it as BAD_REQUEST", async () => {
    const { prisma, handlers, version } = setup();
    await expect(
      handlers.duplicate("p1", { confirmation: "c", copies: 1, sourceVersion: version, values: { name: "Desk", price: "1", sellerId: "ghost", categoryId: "c1" } }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: "sellerId refers to a User that doesn't exist. Choose another one with Edit before." });
    expect(prisma.tables().product).toHaveLength(1);
  });
});

describe("generated panels with the ledger type-check", () => {
  test.each([
    ["prisma", "rest"],
    ["prisma", "trpc"],
    ["pure-sql", "rest"],
    ["pure-sql", "trpc"],
  ] as const)("%s + %s", (orm, api) => {
    const dir = generatedProject({ orm, api, schema: sampleSchema(orm) + (orm === "prisma" ? PRISMA_LEDGER : SQL_LEDGER) });
    expect(typeCheckPanel(dir)).toBe("");
  });
});
