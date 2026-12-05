/**
 * Record duplication end to end, in generated panels, for every supported combination of schema
 * input (Prisma, raw SQL on SQLite) and API layer (REST, tRPC): direct and edited batches, a source
 * that changed, shared file references, atomic rollback and retries, first in a fresh panel and
 * then after `update-schema` applied a schema change around a protected route. The panel's own
 * generated files run: the [id] routes, the tRPC router and handlers, lib/parsed-schema.ts, and
 * the proxy that guards every /api route.
 *
 * Pure-SQL panels run against a real in-memory SQLite database; Prisma panels against the
 * transactional in-memory stand-in in tests/helpers/fake-prisma.ts.
 */
import fs from "fs";
import os from "os";
import path from "path";

import writeProxy from "../templates/config/proxy";
import { ApiLayer } from "../src/shared/api-layer";
import { fakePrisma } from "./helpers/fake-prisma";
import { cleanupProjects, generatedProject, read, sampleSchema, writeJson, writeSchema } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub, TRPCErrorStub } from "./helpers/generated-module";
import { runCommand } from "./helpers/run-command";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

// child_process is mocked as in tests/update-schema-e2e.test.ts: Prisma's commands answer from a
// script of exit codes (`prisma migrate diff --exit-code`: 2 = database behind, 0 = in sync).
// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  execSync: jest.fn(),
  spawnSync: (...args: unknown[]) => (mockSpawnSync ? mockSpawnSync(...args) : { status: 0, stdout: "", stderr: "" }),
}));
const shellExitCodes: number[] = [];
mockSpawnSync = jest.fn(() => ({ status: shellExitCodes.shift() ?? 0, stdout: "", stderr: "" }));

jest.setTimeout(120000);
afterAll(cleanupProjects);

type Orm = "prisma" | "pure-sql";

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

const IMAGE = "https://cdn.example.com/products/lamp.png";

// The sample schema with a stored-file column on Product, plus the duplication ledger.
function initialSchema(orm: Orm): string {
  if (orm === "prisma") {
    return sampleSchema("prisma").replace(/(model Product \{\n[^\n]*\n\s*name\s+String\n)/, "$1  imageUrl   String?\n") + PRISMA_LEDGER;
  }
  return sampleSchema("pure-sql").replace(/(CREATE TABLE "Product" \(\n[^\n]*\n\s*"name" TEXT NOT NULL,\n)/, '$1  "imageUrl" TEXT,\n') + SQL_LEDGER;
}

// The developer's edit: Product gains a column, and a new model appears.
function updatedSchema(orm: Orm): string {
  if (orm === "prisma") {
    return initialSchema(orm)
      .replace(/(\n\s*imageUrl\s+String\?\n)/, "$1  weight     Float?\n")
      .concat("\nmodel Manufacturer {\n  id      String @id @default(uuid())\n  country String\n}\n");
  }
  return initialSchema(orm)
    .replace(/(\n\s*"imageUrl" TEXT,\n)/, '$1  "weight" REAL,\n')
    .concat('\nCREATE TABLE "Manufacturer" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "country" TEXT NOT NULL\n);\n');
}

type Result = { status: number; body: any };

const TRPC_STATUS: Record<string, number> = { BAD_REQUEST: 400, NOT_FOUND: 404, CONFLICT: 409, PRECONDITION_FAILED: 412 };

// "@/server/trpc/init" for running the generated router: every procedure records whether it was
// built on protectedProcedure (the session-checked one) and validates its input with its zod schema.
function trpcInit() {
  const builder = (isProtected: boolean, schema?: any): any => ({
    input: (next: any) => builder(isProtected, next),
    use: () => builder(isProtected, schema),
    query: (fn: any) => ({ isProtected, call: (input: any) => fn({ input: schema ? schema.parse(input) : input, ctx: {} }) }),
    mutation: (fn: any) => ({ isProtected, call: (input: any) => fn({ input: schema ? schema.parse(input) : input, ctx: {} }) }),
  });
  return {
    router: (procedures: any) => procedures,
    protectedProcedure: builder(true),
    publicProcedure: builder(false),
    internalError: (err: unknown) => {
      throw err;
    },
  };
}

/**
 * A running panel over a fresh database seeded with one seller, one category and one product
 * (with a stored image), plus what the developer would do through the UI: duplicate, delete, read.
 */
function openPanel(dir: string, orm: Orm, api: ApiLayer, options: { failOnProductInsert?: number } = {}) {
  const schemaText = read(dir, orm === "prisma" ? "prisma/schema.prisma" : "database/schema.sql");
  const updated = schemaText.includes("Manufacturer");
  let stubs: Record<string, unknown>;
  let rows: (model: string) => Promise<any[]>;
  let ids: { product: unknown; seller: unknown; category: unknown };

  if (orm === "prisma") {
    const prisma = fakePrisma(["user", "category", "product", "order", "orderItem", "review", "manufacturer", "acarajeDuplication"], {
      user: ["email"],
      category: ["name"],
    });
    prisma.tables().user.push({ id: "u1", email: "ana@example.com", name: "Ana", role: "SELLER" });
    prisma.tables().user.push({ id: "u2", email: "bo@example.com", name: "Bo", role: "SELLER" });
    prisma.tables().category.push({ id: "c1", name: "Lighting" });
    prisma.tables().product.push({
      id: "p1", name: "Lamp", imageUrl: IMAGE, price: "19.90", stock: 4, status: "PUBLISHED", sellerId: "u1", categoryId: "c1",
      createdAt: "2026-01-01T00:00:00.000Z", ...(updated ? { weight: 2.5 } : {}),
    });
    if (options.failOnProductInsert) {
      let inserts = 0;
      prisma.hooks.beforeCreate = (name: string) => {
        if (name === "product" && ++inserts === options.failOnProductInsert) throw new Error("disk full");
      };
    }
    stubs = { "@/lib/prisma": { prisma } };
    const delegates: Record<string, string> = { Product: "product", Manufacturer: "manufacturer", AcarajeDuplications: "acarajeDuplication" };
    rows = async (model) => prisma.tables()[delegates[model]].map((r: any) => ({ ...r }));
    ids = { product: "p1", seller: "u1", category: "c1" };
  } else {
    const trigger = options.failOnProductInsert
      ? `CREATE TRIGGER "disk_full" BEFORE INSERT ON "Product" WHEN (SELECT COUNT(*) FROM "Product") >= ${options.failOnProductInsert}
         BEGIN SELECT RAISE(ABORT, 'disk full'); END;`
      : "";
    const { db } = createSqliteKysely(`${schemaText}
      INSERT INTO "User" ("email", "name", "role") VALUES ('ana@example.com', 'Ana', 'SELLER'), ('bo@example.com', 'Bo', 'SELLER');
      INSERT INTO "Category" ("name") VALUES ('Lighting');
      INSERT INTO "Product" ("name", "imageUrl", "price", "stock", "status", "sellerId", "categoryId"${updated ? ', "weight"' : ""})
        VALUES ('Lamp', '${IMAGE}', 19.9, 4, 'PUBLISHED', 1, 1${updated ? ", 2.5" : ""});
      ${trigger}`);
    stubs = { "@/lib/db": { db } };
    rows = (model) => db.selectFrom(model).selectAll().orderBy(model === "AcarajeDuplications" ? "confirmation" : "id").execute();
    ids = { product: 1, seller: 1, category: 1 };
  }
  stubs = { ...stubs, "next/server": nextServerStub, "@/server/trpc/init": trpcInit(), "@trpc/server": { TRPCError: TRPCErrorStub } };

  const { recordVersion } = loadGeneratedModule(dir, "lib/crud/duplication.ts");
  const router = api === "trpc" ? loadGeneratedModule(dir, "server/trpc/routers/crud/index.ts", stubs).crudRouter : null;
  const params = (id: unknown) => ({ params: Promise.resolve({ id: String(id) }) });

  async function viaTrpc(call: () => Promise<any>, created = (out: any) => (out?.replayed ? 200 : 201)): Promise<Result> {
    try {
      const out = await call();
      return { status: created(out), body: out };
    } catch (err: any) {
      return { status: TRPC_STATUS[err.code] ?? 500, body: { error: err.message } };
    }
  }

  return {
    ids,
    rows,
    row: async (model: string, id: unknown) => (await rows(model)).find((r) => r.id === id),
    version: (row: Record<string, unknown>) => recordVersion(row),
    duplicateProcedureIsProtected: () => router?.duplicate.isProtected,
    duplicate: (model: string, id: unknown, body: Record<string, unknown>): Promise<Result> => {
      if (router) return viaTrpc(() => router.duplicate.call({ model, id: String(id), ...body }));
      return loadGeneratedModule(dir, `app/api/crud/${model}/[id]/route.ts`, stubs).POST({ json: async () => body }, params(id));
    },
    remove: (model: string, id: unknown): Promise<Result> => {
      if (router) return viaTrpc(() => router.delete.call({ model, id: String(id) }), () => 200);
      return loadGeneratedModule(dir, `app/api/crud/${model}/[id]/route.ts`, stubs).DELETE({}, params(id));
    },
  };
}

describe("every /api route, duplication included, needs a session", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-dup-proxy-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "proxy.ts"), writeProxy("Acaraje").toString());
  const { proxy, config } = loadGeneratedModule(dir, "proxy.ts", {
    "next/server": {
      NextResponse: { ...nextServerStub.NextResponse, next: () => ({ status: 200, passed: true }), redirect: (url: URL) => ({ status: 307, location: String(url) }) },
    },
    "@/lib/auth/session-token": { SESSION_COOKIE: "session", verifySessionToken: async (token?: string) => (token === "valid" ? { sub: "admin" } : null) },
    "@/lib/auth/config": { tryGetAuthSecret: () => "secret" },
  });
  const request = (pathname: string, token?: string) => ({
    nextUrl: { pathname },
    url: `http://localhost${pathname}`,
    cookies: { get: () => (token ? { value: token } : undefined) },
  });

  test("POST /api/crud/<Model>/<id> is matched by the proxy and refused without a valid session", async () => {
    expect(config.matcher).toContain("/api/:path*");
    expect(await proxy(request("/api/crud/Product/1"))).toEqual({ status: 401, body: { error: "Unauthorized" } });
    expect(await proxy(request("/api/crud/Product/1", "forged"))).toEqual({ status: 401, body: { error: "Unauthorized" } });
    expect(await proxy(request("/api/crud/Product/1", "valid"))).toEqual({ status: 200, passed: true });
    // tRPC's crud.duplicate travels through /api/trpc, behind the same check.
    expect(await proxy(request("/api/trpc/crud.duplicate"))).toEqual({ status: 401, body: { error: "Unauthorized" } });
  });
});

describe.each([
  ["prisma", "rest"],
  ["prisma", "trpc"],
  ["pure-sql", "rest"],
  ["pure-sql", "trpc"],
] as [Orm, ApiLayer][])("record duplication end to end (%s + %s)", (orm, api) => {
  const dir = generatedProject({ orm, api, schema: initialSchema(orm) });
  writeJson(dir, "acaraje.config.json", { api });

  // The scenarios a developer goes through, run against the panel as it is when called.
  function scenarios(stage: string) {
    test(`${stage}: direct duplication copies the source's values into a batch, each copy with its own key`, async () => {
      const panel = openPanel(dir, orm, api);
      const source = await panel.row("Product", panel.ids.product);

      const res = await panel.duplicate("Product", panel.ids.product, { confirmation: "direct", copies: 3, sourceVersion: panel.version(source) });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ model: "Product", copies: 3, replayed: false });
      const products = await panel.rows("Product");
      expect(products).toHaveLength(4);
      expect(new Set(products.map((p) => p.id)).size).toBe(4);
      for (const copy of products.slice(1)) {
        expect(copy).toMatchObject({ name: "Lamp", status: "PUBLISHED", sellerId: source.sellerId, categoryId: source.categoryId });
        expect(Number(copy.price)).toBe(19.9);
      }
      expect(await panel.row("Product", panel.ids.product)).toEqual(source);
    });

    test(`${stage}: Edit before applies the submitted values to every copy`, async () => {
      const panel = openPanel(dir, orm, api);
      const source = await panel.row("Product", panel.ids.product);
      const otherSeller = orm === "prisma" ? "u2" : 2;
      const values = { name: "Desk lamp", imageUrl: IMAGE, price: 24, stock: 1, status: "DRAFT", sellerId: otherSeller, categoryId: source.categoryId };

      const res = await panel.duplicate("Product", panel.ids.product, { confirmation: "edited", copies: 2, sourceVersion: panel.version(source), values });

      expect(res.status).toBe(201);
      const copies = (await panel.rows("Product")).slice(1);
      expect(copies).toHaveLength(2);
      for (const copy of copies) expect(copy).toMatchObject({ name: "Desk lamp", status: "DRAFT", sellerId: otherSeller });
    });

    test(`${stage}: a source that changed since duplication started stops the batch`, async () => {
      const panel = openPanel(dir, orm, api);
      const seen = await panel.row("Product", panel.ids.product);
      // Someone else edits the row in the meantime: the version the browser holds no longer matches.
      const res = await panel.duplicate("Product", panel.ids.product, { confirmation: "stale", copies: 1, sourceVersion: panel.version({ ...seen, stock: 99 }) });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe("This Product record changed since you started duplicating it. Start again from the updated row.");
      expect(await panel.rows("Product")).toHaveLength(1);
    });

    test(`${stage}: copies share the source's stored file, and deleting one leaves the file to the others`, async () => {
      const panel = openPanel(dir, orm, api);
      const source = await panel.row("Product", panel.ids.product);
      const res = await panel.duplicate("Product", panel.ids.product, { confirmation: "files", copies: 2, sourceVersion: panel.version(source) });
      expect(res.status).toBe(201);

      const [first] = (await panel.rows("Product")).slice(1);
      expect((await panel.remove("Product", first.id)).status).toBe(200);

      const left = await panel.rows("Product");
      expect(left).toHaveLength(2);
      expect(left.map((p) => p.imageUrl)).toEqual([IMAGE, IMAGE]);
      // Record routes never reach storage, so nothing can delete the shared file behind them.
      const routeFile = api === "trpc" ? "server/trpc/routers/crud/models/Product.ts" : "app/api/crud/Product/[id]/route.ts";
      expect(read(dir, routeFile)).not.toMatch(/lib\/storage|minio|@google-cloud\/storage/);
    });

    test(`${stage}: a failure part-way through the batch rolls every copy back`, async () => {
      // The third insert fails: two copies were already written inside the transaction.
      const panel = openPanel(dir, orm, api, { failOnProductInsert: 3 });
      const source = await panel.row("Product", panel.ids.product);

      const res = await panel.duplicate("Product", panel.ids.product, { confirmation: "rollback", copies: 3, sourceVersion: panel.version(source) });

      expect(res.status).toBe(500);
      expect(res.body.error).toMatch(/disk full/);
      expect(await panel.rows("Product")).toHaveLength(1);
      expect(await panel.rows("AcarajeDuplications")).toHaveLength(0);
    });

    test(`${stage}: retrying a confirmation returns its first outcome instead of creating the batch again`, async () => {
      const panel = openPanel(dir, orm, api);
      const request = { confirmation: "retry", copies: 2, sourceVersion: panel.version(await panel.row("Product", panel.ids.product)) };

      const first = await panel.duplicate("Product", panel.ids.product, request);
      const again = await panel.duplicate("Product", panel.ids.product, request);

      expect(first.status).toBe(201);
      expect(again.status).toBe(200);
      expect(again.body).toEqual({ ...first.body, replayed: true });
      expect(await panel.rows("Product")).toHaveLength(3);
      expect(await panel.rows("AcarajeDuplications")).toHaveLength(1);
      // A new duplication starts with a new confirmation, and creates a new batch.
      const next = await panel.duplicate("Product", panel.ids.product, { ...request, confirmation: "retry-2" });
      expect(next.status).toBe(201);
      expect(await panel.rows("Product")).toHaveLength(5);
    });

    if (api === "trpc") {
      test(`${stage}: crud.duplicate is a protected procedure`, () => {
        expect(openPanel(dir, orm, api).duplicateProcedureIsProtected()).toBe(true);
      });
    }
  }

  scenarios("fresh panel");

  test("update-schema applies a schema change around the protected Product routes", async () => {
    const design = JSON.parse(read(dir, "acaraje-design.json"));
    design.PANEL.config.routes.protected = ["Product"];
    writeJson(dir, "acaraje-design.json", design);
    const protectedFile = api === "trpc" ? "server/trpc/routers/crud/models/Product.ts" : "app/api/crud/Product/[id]/route.ts";
    const before = read(dir, protectedFile);
    writeSchema(dir, orm, updatedSchema(orm));
    // Prisma: database behind, migration succeeds, database in sync afterwards.
    if (orm === "prisma") shellExitCodes.push(2, 0, 0);

    // Confirms the migration, then the conflict copy for the protected route.
    const run = await runCommand("update-schema", dir, { confirms: [true, true] });

    expect(run.exitCodes).toEqual([]);
    expect(read(dir, protectedFile)).toBe(before);
    expect(read(dir, "lib/parsed-schema.ts")).toContain("weight");
  });

  scenarios("after update-schema");

  test("after update-schema: the protected route copies the new column, and the new model can be duplicated", async () => {
    const panel = openPanel(dir, orm, api);
    const source = await panel.row("Product", panel.ids.product);
    expect(source.weight).toBe(2.5);

    const res = await panel.duplicate("Product", panel.ids.product, { confirmation: "weight", copies: 1, sourceVersion: panel.version(source) });

    expect(res.status).toBe(201);
    expect((await panel.rows("Product"))[1].weight).toBe(2.5);

    const manufacturer = await panel.duplicate("Manufacturer", orm === "prisma" ? "m1" : 1, { confirmation: "m", copies: 1, sourceVersion: "x" });
    // The new model's routes exist and answer through the duplication workflow (no such record yet).
    expect(manufacturer.status).toBe(404);
    expect(manufacturer.body.error).toBe("The Manufacturer record to duplicate no longer exists");
  });
});
