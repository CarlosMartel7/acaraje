/**
 * Confirming an import (app/api/import/[model]/commit/route.ts and lib/import/commit.ts): the
 * accepted subset is revalidated and created once per request id, in one transaction with its
 * outcome. Pure-SQL runs against a real in-memory SQLite database; Prisma against an in-memory
 * Prisma Client whose interactive transactions commit or discard their writes as one.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { IMPORT_LEDGER_TABLE } from "../src/shared/import-ledger";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

const SAMPLE_DBS = path.join(__dirname, "sampleDBs");
const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function writeSchema(text: string, file: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-commit-"));
  tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, file), text);
  return path.join(dir, file);
}

function generate(schema: PrismaSchema.ParsedSchema, orm: "prisma" | "pure-sql"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-commit-app-"));
  tmpDirs.push(dir);
  generateCRUD(schema, orm, "rest", dir);
  return dir;
}

type Auth = { ok: boolean };

/** The preview and commit routes of a generated app, wired to the given database stubs. */
function routes(appDir: string, schema: PrismaSchema.ParsedSchema, stubs: Record<string, unknown>, auth: Auth = { ok: true }) {
  const allStubs = {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/auth/require-auth": {
      requireAuthResponse: async () =>
        auth.ok ? { session: { username: "admin" } } : { error: { status: 401, body: { error: "Unauthorized" } } },
    },
    ...stubs,
  };
  const preview = loadGeneratedModule(appDir, "app/api/import/[model]/preview/route.ts", allStubs);
  const commit = loadGeneratedModule(appDir, "app/api/import/[model]/commit/route.ts", allStubs);

  const form = (fileName: string, text: string, fields: Record<string, unknown>) => {
    const body = new FormData();
    body.set("file", new File([text], fileName));
    for (const [name, value] of Object.entries(fields)) body.set(name, typeof value === "string" ? value : JSON.stringify(value));
    return body;
  };
  const ctx = (model: string) => ({ params: Promise.resolve({ model }) });

  return {
    async preview(model: string, fileName: string, text: string, mappings?: unknown) {
      const req = new Request("http://localhost/x", { method: "POST", body: form(fileName, text, mappings ? { mappings } : {}) });
      return preview.POST(req, ctx(model));
    },
    async commit(model: string, requestId: string | null, fileName: string, text: string, fields: Record<string, unknown>) {
      const headers: Record<string, string> = requestId ? { "idempotency-key": requestId } : {};
      const req = new Request("http://localhost/x", { method: "POST", headers, body: form(fileName, text, fields) });
      return commit.POST(req, ctx(model));
    },
    /** Preview, then confirm exactly what the preview accepted, as the dialog does. */
    async previewAndCommit(model: string, requestId: string, fileName: string, text: string) {
      const shown = await this.preview(model, fileName, text);
      const accepted = acceptedRows(shown.body);
      return {
        shown,
        accepted,
        result: await this.commit(model, requestId, fileName, text, { mappings: shown.body.mappings, accepted }),
      };
    },
  };
}

/** The row numbers a preview accepted: every row it didn't reject. */
function acceptedRows(previewBody: any): number[] {
  const rejected = new Set(previewBody.validation.rejected.map((r: any) => r.number));
  const firstRow = previewBody.format === "csv" ? 2 : 1;
  return Array.from({ length: previewBody.rowCount }, (_, i) => i + firstRow).filter((n) => !rejected.has(n));
}

describe("pure-SQL (SQLite)", () => {
  const schemaText = fs.readFileSync(path.join(SAMPLE_DBS, "schema.sqlite.sql"), "utf-8");
  // Product.stock gets a CHECK constraint validation can't see, to make a write fail mid-batch.
  const checkedText = schemaText.replace('"stock" INTEGER NOT NULL DEFAULT 0,', '"stock" INTEGER NOT NULL DEFAULT 0 CHECK ("stock" >= 0),');
  const schema = sqlParser(writeSchema(checkedText, "schema.sql"), "Sqlite");
  const appDir = generate(schema, "pure-sql");

  function database() {
    const handle = createSqliteKysely(
      checkedText +
        `INSERT INTO "User" ("email", "name") VALUES ('ada@example.com', 'Ada');
INSERT INTO "Category" ("name") VALUES ('Books');`,
    );
    const users = async () =>
      (await handle.db.selectFrom("User").select(["email", "name", "role"]).orderBy("id").execute()) as { email: string; name: string; role: string }[];
    const count = async (table: string) => {
      const row: any = await handle.db.selectFrom(table).select((eb: any) => eb.fn.countAll().as("n")).executeTakeFirst();
      return Number(row.n);
    };
    const ledgerRows = async () => handle.db.selectFrom(IMPORT_LEDGER_TABLE).selectAll().execute().catch(() => []);
    return { ...handle, users, count, ledgerRows };
  }

  const usersCsv = "email,name,role\ngrace@example.com,Grace,\nada@example.com,Ada again,\nalan@example.com,Alan,ADMIN\n";

  test("creates only the accepted rows, generating keys and defaults, and reports what was skipped", async () => {
    const db = database();
    const api = routes(appDir, schema, { "@/lib/db": { db: db.db } });

    const { shown, accepted, result } = await api.previewAndCommit("User", "request-0001", "users.csv", usersCsv);

    expect(shown.body.validation.rejectedCount).toBe(1);
    expect(accepted).toEqual([2, 4]);
    expect(result.status).toBe(201);
    expect(result.body).toEqual({
      status: "committed",
      outcome: {
        model: "User",
        fileName: "users.csv",
        rowLabel: "Row",
        rowCount: 3,
        created: 2,
        skipped: [{ number: 3, issues: [{ field: "email", message: 'Email "ada@example.com" already exists' }] }],
      },
    });
    expect(await db.users()).toEqual([
      { email: "ada@example.com", name: "Ada", role: "BUYER" },
      { email: "grace@example.com", name: "Grace", role: "BUYER" },
      { email: "alan@example.com", name: "Alan", role: "ADMIN" },
    ]);
    expect((await db.ledgerRows()).map((r: any) => r.id)).toEqual(["request-0001"]);
    db.close();
  });

  test("a retry after a dropped response returns the original outcome without importing again", async () => {
    const db = database();
    const api = routes(appDir, schema, { "@/lib/db": { db: db.db } });
    const { accepted, result } = await api.previewAndCommit("User", "request-0002", "users.csv", usersCsv);

    // The retry resends the same confirmation. Revalidating now would reject every row (they
    // exist), but the committed request is answered from the ledger first.
    const retry = await api.commit("User", "request-0002", "users.csv", usersCsv, { mappings: [], accepted });

    expect(retry).toEqual({ status: 200, body: { status: "replayed", outcome: result.body.outcome } });
    expect(await db.count("User")).toBe(3);
    db.close();
  });

  test("concurrent confirmations of the same request create one batch", async () => {
    const db = database();
    const api = routes(appDir, schema, { "@/lib/db": { db: db.db } });
    const shown = await api.preview("User", "users.csv", usersCsv);
    const fields = { mappings: shown.body.mappings, accepted: acceptedRows(shown.body) };

    const results = await Promise.all([
      api.commit("User", "request-0003", "users.csv", usersCsv, fields),
      api.commit("User", "request-0003", "users.csv", usersCsv, fields),
    ]);

    expect(results.map((r: any) => r.body.status).sort()).toEqual(["committed", "replayed"]);
    expect(results[0].body.outcome).toEqual(results[1].body.outcome);
    expect(await db.count("User")).toBe(3);
    expect(await db.ledgerRows()).toHaveLength(1);
    db.close();
  });

  test("data that changed since the preview stops the confirmation before anything is written", async () => {
    const db = database();
    const api = routes(appDir, schema, { "@/lib/db": { db: db.db } });
    const shown = await api.preview("User", "users.csv", usersCsv);
    // Someone creates Alan between the preview and the confirmation.
    await db.db.insertInto("User").values({ email: "alan@example.com", name: "Alan" }).execute();

    const res = await api.commit("User", "request-0004", "users.csv", usersCsv, { mappings: shown.body.mappings, accepted: acceptedRows(shown.body) });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("PREVIEW_CHANGED");
    expect(res.body.error).toMatch(/changed since the preview \(1 now\)\. Nothing was written/);
    expect(res.body.validation.rejected.map((r: any) => r.number)).toEqual([3, 4]);
    expect((await db.users()).map((u) => u.email)).toEqual(["ada@example.com", "alan@example.com"]);
    expect(await db.ledgerRows()).toEqual([]);
    db.close();
  });

  test("a session that ended since the preview is refused before anything is written", async () => {
    const db = database();
    const auth = { ok: true };
    const api = routes(appDir, schema, { "@/lib/db": { db: db.db } }, auth);
    const shown = await api.preview("User", "users.csv", usersCsv);
    auth.ok = false;

    const res = await api.commit("User", "request-0005", "users.csv", usersCsv, { mappings: shown.body.mappings, accepted: acceptedRows(shown.body) });

    expect(res).toEqual({ status: 401, body: { error: "Unauthorized" } });
    expect(await db.count("User")).toBe(1);
    db.close();
  });

  test("a write failure after an earlier row succeeded rolls back the whole batch", async () => {
    const db = database();
    const api = routes(appDir, schema, { "@/lib/db": { db: db.db } });
    const products = "name,price,stock,seller email,category name\nLamp,10,5,ada@example.com,Books\nDesk,99,-1,ada@example.com,Books\n";

    const { shown, result } = await api.previewAndCommit("Product", "request-0006", "products.csv", products);

    expect(shown.body.validation.validCount).toBe(2);
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({ code: "WRITE_FAILED", row: 3 });
    expect(result.body.error).toMatch(/^Row 3 couldn't be saved: .*CHECK constraint failed.*\. The import was rolled back, so no records were created\.$/);
    expect(await db.count("Product")).toBe(0);
    expect(await db.ledgerRows()).toEqual([]);
    db.close();
  });

  test("with no valid rows nothing is written", async () => {
    const db = database();
    const api = routes(appDir, schema, { "@/lib/db": { db: db.db } });

    const res = await api.commit("User", "request-0007", "users.csv", "email,name\nada@example.com,Dup\n", {
      mappings: [
        { column: "email", target: { field: "email" } },
        { column: "name", target: { field: "name" } },
      ],
      accepted: [2],
    });

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: "NOTHING_TO_IMPORT", validation: { validCount: 0, rejectedCount: 1 } });
    expect(await db.count("User")).toBe(1);
    db.close();
  });

  test("refuses a confirmation without a request id, mappings or accepted rows", async () => {
    const db = database();
    const api = routes(appDir, schema, { "@/lib/db": { db: db.db } });
    const mappings = [{ column: "email", target: { field: "email" } }];

    expect((await api.commit("User", null, "u.csv", usersCsv, { mappings, accepted: [2] })).body.error).toMatch(/Idempotency-Key/);
    expect((await api.commit("User", "request-0008", "u.csv", usersCsv, { accepted: [2] })).body.error).toMatch(/form field "mappings"/);
    expect((await api.commit("User", "request-0008", "u.csv", usersCsv, { mappings })).body.error).toMatch(/form field "accepted"/);
    expect((await api.commit("User", "request-0008", "u.csv", usersCsv, { mappings, accepted: "[0]" })).status).toBe(400);
    expect(await db.count("User")).toBe(1);
    db.close();
  });

  test("a request id that committed for another table is refused", async () => {
    const db = database();
    const api = routes(appDir, schema, { "@/lib/db": { db: db.db } });
    await api.previewAndCommit("User", "request-0009", "users.csv", usersCsv);

    const res = await api.commit("Category", "request-0009", "c.csv", "name\nGames\n", { mappings: [{ column: "name", target: { field: "name" } }], accepted: [2] });

    expect(res).toEqual({ status: 409, body: { error: "Import request request-0009 was already used for User", code: "REQUEST_CONFLICT" } });
    expect(await db.count("Category")).toBe(1);
    db.close();
  });
});

/**
 * An in-memory Prisma Client over the sample schema: delegates for every model plus the ledger,
 * answering the reader's findMany queries and create(), with interactive transactions that apply
 * their writes only if the callback resolves.
 */
function fakePrisma(seed: Record<string, Record<string, unknown>[]>, options: { withLedger?: boolean } = {}) {
  type Tables = Record<string, Record<string, unknown>[]>;
  let committed: Tables = JSON.parse(JSON.stringify({ acarajeImportBatch: [], ...seed }));
  const created: { model: string; data: Record<string, unknown> }[] = [];
  let nextId = 1;

  const matches = (row: Record<string, unknown>, where: Record<string, any>): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (key === "OR") return (cond as any[]).some((w) => matches(row, w));
      if (cond && typeof cond === "object" && "in" in cond) return cond.in.some((v: unknown) => String(v) === String(row[key]));
      return String(cond) === String(row[key]);
    });

  const client = (tables: Tables, log: typeof created): any =>
    Object.fromEntries(
      Object.keys(tables)
        .filter((name) => options.withLedger !== false || name !== "acarajeImportBatch")
        .map((name) => [
          name,
          {
            findMany: async ({ where, select }: any) =>
              tables[name].filter((r) => matches(r, where)).map((r) => Object.fromEntries(Object.keys(select).map((k) => [k, r[k]]))),
            findUnique: async ({ where, select }: any) => {
              const row = tables[name].find((r) => r.id === where.id);
              return row ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : null;
            },
            create: async ({ data }: any) => {
              if (name === "acarajeImportBatch" && tables[name].some((r) => r.id === data.id)) {
                throw Object.assign(new Error("Unique constraint failed on the fields: (`id`)"), { code: "P2002" });
              }
              const row = { id: data.id ?? `gen-${nextId++}`, ...data };
              tables[name].push(row);
              if (name !== "acarajeImportBatch") log.push({ model: name, data });
              return row;
            },
            update: async ({ where, data }: any) => {
              const row = tables[name].find((r) => r.id === where.id)!;
              Object.assign(row, data);
              return row;
            },
          },
        ]),
    );

  const pending: typeof created = [];
  const prisma = {
    ...client(committed, created),
    $transaction: async (fn: (tx: any) => Promise<unknown>) => {
      const staged: Tables = Object.fromEntries(Object.entries(committed).map(([k, rows]) => [k, rows.map((r) => ({ ...r }))]));
      pending.length = 0;
      const result = await fn(client(staged, pending));
      committed = staged;
      Object.assign(prisma, client(committed, created));
      created.push(...pending);
      return result;
    },
  };
  return { prisma, created, tables: () => committed };
}

describe("Prisma", () => {
  const ADA = "11111111-1111-4111-8111-111111111111";
  const BOOKS = "33333333-3333-4333-8333-333333333333";
  const base = fs.readFileSync(path.join(SAMPLE_DBS, "schema.prisma"), "utf-8");
  // A model with BigInt and Json columns, to check what reaches Prisma.
  const schemaText = `${base}\nmodel Metric {\n  id    String @id @default(uuid())\n  views BigInt\n  meta  Json?\n}\n`;
  const schema = prismaParser(writeSchema(schemaText, "schema.prisma"));
  const appDir = generate(schema, "prisma");
  const DbNull = Symbol("DbNull");
  const seed = () => ({ user: [{ id: ADA, email: "ada@example.com" }], category: [{ id: BOOKS, name: "Books" }], product: [], review: [], metric: [] });

  test("asks for the ledger model before the first import, writing nothing", async () => {
    const fake = fakePrisma(seed(), { withLedger: false });
    const api = routes(appDir, schema, { "@/lib/prisma": { prisma: fake.prisma }, "@prisma/client": { Prisma: { DbNull } } });

    const res = await api.commit("Category", "request-0101", "c.csv", "name\nGames\n", { mappings: [{ column: "name", target: { field: "name" } }], accepted: [2] });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("LEDGER_SETUP");
    expect(res.body.error).toMatch(/add this model to your Prisma schema/);
    expect(res.body.setup).toContain("model AcarajeImportBatch {");
    expect(fake.created).toEqual([]);
  });

  test("creates the accepted rows through the delegates, resolving lookups, then replays the request", async () => {
    const fake = fakePrisma(seed());
    const api = routes(appDir, schema, { "@/lib/prisma": { prisma: fake.prisma }, "@prisma/client": { Prisma: { DbNull } } });
    const products = "name,price,seller email,category name\nLamp,10.50,ada@example.com,Books\nDesk,99,nobody@example.com,Books\n";

    const { accepted, result } = await api.previewAndCommit("Product", "request-0102", "products.csv", products);
    const retry = await api.commit("Product", "request-0102", "products.csv", products, { mappings: [], accepted });

    expect(result.status).toBe(201);
    expect(result.body.outcome).toMatchObject({ created: 1, skipped: [{ number: 3 }] });
    expect(fake.created).toEqual([{ model: "product", data: { name: "Lamp", price: "10.50", sellerId: ADA, categoryId: BOOKS } }]);
    expect(retry.body).toEqual({ status: "replayed", outcome: result.body.outcome });
    expect(fake.created).toHaveLength(1);
    expect(fake.tables().acarajeImportBatch.map((r) => r.id)).toEqual(["request-0102"]);
  });

  test("BigInt values reach Prisma as bigint, and a null Json value as Prisma.DbNull", async () => {
    const fake = fakePrisma(seed());
    const api = routes(appDir, schema, { "@/lib/prisma": { prisma: fake.prisma }, "@prisma/client": { Prisma: { DbNull } } });

    const { result } = await api.previewAndCommit("Metric", "request-0103", "m.json", '[{"views":"9007199254740993","meta":null},{"views":2,"meta":{"a":[1]}}]');

    expect(result.status).toBe(201);
    expect(fake.created.map((c) => c.data)).toEqual([
      { views: BigInt("9007199254740993"), meta: DbNull },
      { views: BigInt(2), meta: { a: [1] } },
    ]);
  });
});
