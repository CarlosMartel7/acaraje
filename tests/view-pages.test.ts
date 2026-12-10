/**
 * Database Views pages: read-only pages over the views lib/parsed-views.ts verified. Rows are read a
 * page at a time with the search, filters and sorting model lists offer, validated against the
 * view's verified columns; a view has no key, so its rows are ordered by every sortable column and
 * the page is told how. Prisma and pure-SQL panels run the same Kysely-built queries. After a failed
 * read, a local (next dev) panel checks the catalog to say whether the panel must synchronize; a
 * deployed one never does. Views never become models: no CRUD, seed or import entry reaches them.
 */
import fs from "fs";
import path from "path";
import { sql } from "kysely";

import { normalizeCatalog } from "../src/metadata/catalog";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import writeParsedViews from "../templates/lib/parsed-views";
import { CATALOG_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-catalog";
import { sqliteCatalogOutput } from "./helpers/catalog-script";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { TRPCErrorStub, loadGeneratedModule, nextServerStub, trpcRouterStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

afterAll(cleanupProjects);

const TABLES = `
CREATE TABLE "Customer" (
  "id" INTEGER PRIMARY KEY,
  "email" TEXT NOT NULL,
  "tier" TEXT NOT NULL,
  "joined" DATETIME NOT NULL
);
`;

const ROWS = `
INSERT INTO "Customer" VALUES
  (1, 'ana@example.com', 'gold', '2026-01-05 10:00:00'),
  (2, 'bo@example.com', 'basic', '2026-02-01 09:30:00'),
  (3, 'cy@example.com', 'gold', '2026-02-11 12:00:00'),
  (4, 'di@example.com', 'basic', '2026-03-03 08:15:00'),
  (5, 'ed@example.com', 'silver', '2026-03-20 17:45:00'),
  (6, 'fa@example.com', 'basic', '2026-04-02 11:00:00'),
  (7, 'gu@example.com', 'gold', '2026-05-30 19:20:00');
`;

const VIEWS = `
CREATE VIEW "CustomerDirectory" AS SELECT "tier", "email", "joined" FROM "Customer";
CREATE VIEW "TierCounts" AS SELECT "tier", COUNT(*) AS "members" FROM "Customer" GROUP BY "tier";
`;

const DDL = `${TABLES}${ROWS}${VIEWS}`;

/** The view snapshot a real catalog read of `ddl` publishes. */
async function snapshotOf(ddl: string): Promise<SchemaMetadata.ViewSnapshot> {
  const output = await sqliteCatalogOutput(ddl);
  const line = output.split("\n").find((candidate) => candidate.startsWith(CATALOG_SCRIPT_RESULT_MARKER))!;
  const normalized = normalizeCatalog("sqlite", JSON.parse(line.slice(CATALOG_SCRIPT_RESULT_MARKER.length)).results);
  if (!normalized.ok) throw new Error(normalized.error);
  return { status: "verified", verifiedAt: "2026-12-09T12:00:00.000Z", dialect: "sqlite", views: normalized.catalog.views, unavailable: [] };
}

const PRISMA_SCHEMA = `
datasource db {
  provider = "sqlite"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model Customer {
  id     Int      @id
  email  String
  tier   String
  joined DateTime
}
`;

function panel(orm: "prisma" | "pure-sql", snapshot: SchemaMetadata.ViewSnapshot, api: "rest" | "trpc" = "rest"): string {
  const dir = generatedProject(orm === "prisma" ? { orm, api, schema: PRISMA_SCHEMA } : { orm, api, schema: TABLES });
  generateRestOfApi(api, dir);
  fs.writeFileSync(path.join(dir, "lib", "parsed-views.ts"), writeParsedViews(snapshot).toString());
  return dir;
}

/** "@/lib/prisma" over node:sqlite: $queryRawUnsafe binds the parameters the compiled query carries. */
function sqlitePrisma(ddl: string) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(":memory:");
  database.exec(ddl);
  const queries: string[] = [];
  const prisma = {
    $queryRawUnsafe: async (query: string, ...params: unknown[]) => {
      queries.push(query);
      return database.prepare(query).all(...params);
    },
  };
  return { prisma, database, queries };
}

function withNodeEnv<T>(value: string, run: () => Promise<T>): Promise<T> {
  const env = process.env as Record<string, string | undefined>;
  const previous = env.NODE_ENV;
  env.NODE_ENV = value;
  return run().finally(() => {
    env.NODE_ENV = previous;
  });
}

const ID = { directory: "/CustomerDirectory", counts: "/TierCounts" };

describe("reading views on a pure-SQL panel", () => {
  let snapshot: SchemaMetadata.ViewSnapshot;
  let dir: string;
  let read: (id: string, request?: Views.RowsRequest) => Promise<any>;

  beforeAll(async () => {
    snapshot = await snapshotOf(DDL);
    dir = panel("pure-sql", snapshot);
    const { db } = createSqliteKysely(DDL);
    const lib = loadGeneratedModule(dir, "lib/views/read.ts", { "@/lib/db": { db } });
    read = (id, request = {}) => lib.readViewRows(id, request);
  });

  test("lists the verified views with their column kinds, never their definitions", () => {
    const { db } = createSqliteKysely(DDL);
    const list = loadGeneratedModule(dir, "lib/views/catalog.ts", { "@/lib/db": { db } }).viewList();
    expect(list).toEqual({
      status: "verified",
      verifiedAt: "2026-12-09T12:00:00.000Z",
      dialect: "sqlite",
      views: [
        {
          id: ID.directory,
          schema: null,
          name: "CustomerDirectory",
          columns: [
            { name: "tier", type: "TEXT", kind: "string" },
            { name: "email", type: "TEXT", kind: "string" },
            { name: "joined", type: "DATETIME", kind: "datetime" },
          ],
        },
        // COUNT(*) has no declared type in SQLite, so "members" can't be filtered or sorted.
        { id: ID.counts, schema: null, name: "TierCounts", columns: [{ name: "tier", type: "TEXT", kind: "string" }, { name: "members", type: null, kind: null }] },
      ],
      unavailable: [],
    });
    expect(JSON.stringify(list)).not.toContain("CREATE VIEW");
  });

  test("pages a keyless view in one order, every sortable column breaking ties", async () => {
    const pages = await Promise.all([1, 2, 3].map((page) => read(ID.directory, { page, pageSize: 3 })));
    for (const result of pages) expect(result.ok).toBe(true);
    const [first] = pages;
    expect(first.data).toMatchObject({ total: 7, page: 1, pageSize: 3, pageCount: 3, ordering: { columns: ["tier", "email", "joined"], complete: true } });
    const emails = pages.flatMap((result) => result.data.records.map((record: { email: string }) => record.email));
    // Every row exactly once across the pages, ordered by tier, then email.
    expect(emails).toEqual([
      "bo@example.com",
      "di@example.com",
      "fa@example.com",
      "ana@example.com",
      "cy@example.com",
      "gu@example.com",
      "ed@example.com",
    ]);
    // Rows carry the view's columns only, and no id.
    expect(Object.keys(first.data.records[0])).toEqual(["tier", "email", "joined"]);
  });

  test("puts the requested sort first and says when the order can't tell every row apart", async () => {
    const sorted = await read(ID.directory, { sortField: "joined", sortOrder: "desc", pageSize: 2 });
    expect(sorted.data.ordering.columns).toEqual(["joined", "tier", "email"]);
    expect(sorted.data.records.map((record: { email: string }) => record.email)).toEqual(["gu@example.com", "fa@example.com"]);

    const counts = await read(ID.counts);
    expect(counts.data.ordering).toEqual({ columns: ["tier"], complete: false });
    expect(counts.data.records).toEqual([
      { tier: "basic", members: 3 },
      { tier: "gold", members: 3 },
      { tier: "silver", members: 1 },
    ]);
  });

  test("searches, filters and sorts on the server, validated like model lists", async () => {
    const searched = await read(ID.directory, { search: "U@EXAMPLE" });
    expect(searched.data.records.map((record: { email: string }) => record.email)).toEqual(["gu@example.com"]);

    const filters = {
      type: "group",
      combinator: "and",
      children: [
        { field: "tier", operator: "equals", value: "gold" },
        { field: "joined", operator: "gte", value: "2026-02-01T00:00:00.000Z" },
      ],
    };
    const filtered = await read(ID.directory, { filters });
    expect(filtered.data.total).toBe(2);
    expect(filtered.data.records.map((record: { email: string }) => record.email)).toEqual(["cy@example.com", "gu@example.com"]);

    const field = (name: string) => ({ type: "group", combinator: "and", children: [{ field: name, operator: "equals", value: "1" }] });
    expect(await read(ID.directory, { filters: field("id") })).toEqual({ ok: false, status: 400, error: expect.stringContaining('Field "id"') });
    expect(await read(ID.counts, { filters: field("members") })).toMatchObject({ ok: false, status: 400 });
    expect(await read(ID.counts, { sortField: "members" })).toEqual({ ok: false, status: 400, error: 'Field "members" cannot be sorted' });
    expect(await read(ID.directory, { page: 0 })).toMatchObject({ ok: false, status: 400 });
    expect(await read(ID.directory, { pageSize: 101 })).toMatchObject({ ok: false, status: 400 });
    expect(await read(ID.directory, { page: "2.5" })).toMatchObject({ ok: false, status: 400 });
    expect(await read("/Customer")).toEqual({ ok: false, status: 404, error: "View not found" });
  });
});

test("a Prisma panel reads the same rows, through $queryRawUnsafe", async () => {
  const snapshot = await snapshotOf(DDL);
  const request = { sortField: "email", sortOrder: "asc", pageSize: 4, page: 2, search: "example" };

  const { db } = createSqliteKysely(DDL);
  const sqlRows = await loadGeneratedModule(panel("pure-sql", snapshot), "lib/views/read.ts", { "@/lib/db": { db } }).readViewRows(ID.directory, request);

  const { prisma, queries } = sqlitePrisma(DDL);
  const prismaDir = panel("prisma", snapshot);
  const prismaRows = await loadGeneratedModule(prismaDir, "lib/views/read.ts", { "@/lib/prisma": { prisma } }).readViewRows(ID.directory, request);

  expect(prismaRows.data.records).toEqual(sqlRows.data.records);
  expect(prismaRows.data.total).toBe(7);
  for (const query of queries) expect(query.trimStart()).toMatch(/^select\b/i);
  // Prisma keeps SQLite datetimes as epoch milliseconds, which the SQLite comparison can't read.
  const catalog = loadGeneratedModule(prismaDir, "lib/views/catalog.ts", { "@/lib/prisma": { prisma } });
  expect(catalog.findView(ID.directory).summary.columns.find((column: Views.Column) => column.name === "joined").kind).toBeNull();
});

describe("a failed read", () => {
  let snapshot: SchemaMetadata.ViewSnapshot;
  beforeAll(async () => {
    snapshot = await snapshotOf(DDL);
  });

  async function readAfter(change: string, env = "development") {
    const { db } = createSqliteKysely(DDL);
    // One statement at a time: a prepared statement runs only the first.
    for (const statement of change.split(";").filter((part) => part.trim())) await sql.raw(statement).execute(db);
    const lib = loadGeneratedModule(panel("pure-sql", snapshot), "lib/views/read.ts", { "@/lib/db": { db } });
    return withNodeEnv<any>(env, () => lib.readViewRows(ID.directory, {}));
  }

  test("tells a local panel to synchronize when the view was dropped", async () => {
    expect(await readAfter(`DROP VIEW "CustomerDirectory"`)).toEqual({
      ok: false,
      status: 500,
      error: "The view CustomerDirectory is no longer in the database. Run `npx acaraje update-schema` to synchronize the panel's views.",
      failure: { kind: "drift", message: expect.any(String), synchronize: true },
    });
  });

  test("tells a local panel to synchronize when the view's columns changed", async () => {
    const result = await readAfter(`DROP VIEW "CustomerDirectory"; CREATE VIEW "CustomerDirectory" AS SELECT "tier", "email" AS "mail" FROM "Customer";`);
    expect(result.failure).toEqual({
      kind: "drift",
      message: "The columns of CustomerDirectory changed since the panel last synchronized (now: tier, mail). Run `npx acaraje update-schema` to synchronize the panel's views.",
      synchronize: true,
    });
  });

  test("explains a view that is installed but can't be read, without asking to synchronize", async () => {
    const result = await readAfter(`DROP TABLE "Customer"`);
    expect(result.failure).toEqual({ kind: "query", message: expect.stringMatching(/is in the database but can't be read: .*no such table/), synchronize: false });
  });

  test("tells a database that doesn't answer from a view that changed", async () => {
    const failing = { $queryRawUnsafe: async () => Promise.reject(new Error("connect ECONNREFUSED postgresql://admin:secret@db:5432/app")) };
    const prismaDir = panel("prisma", snapshot);
    const lib = loadGeneratedModule(prismaDir, "lib/views/read.ts", { "@/lib/prisma": { prisma: failing } });
    const result = await withNodeEnv<any>("development", () => lib.readViewRows(ID.directory, {}));
    expect(result.failure).toEqual({
      kind: "connection",
      message: expect.stringContaining("didn't answer a catalog check either"),
      synchronize: false,
    });
    expect(result.error).not.toContain("secret");
  });

  test("never makes a deployed panel inspect the catalog", async () => {
    const { prisma, database, queries } = sqlitePrisma(DDL);
    database.exec(`DROP VIEW "CustomerDirectory"`);
    const lib = loadGeneratedModule(panel("prisma", snapshot), "lib/views/read.ts", { "@/lib/prisma": { prisma } });
    const logged = jest.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = await withNodeEnv("production", () => lib.readViewRows(ID.directory, {}));
      expect(result).toEqual({
        ok: false,
        status: 500,
        error: "The view CustomerDirectory couldn't be read.",
        failure: { kind: "query", message: "The view CustomerDirectory couldn't be read.", synchronize: false },
      });
      expect(queries.some((query) => /sqlite_master|pragma_table_info/i.test(query))).toBe(false);
      expect(logged).toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });
});

describe("the endpoints", () => {
  let snapshot: SchemaMetadata.ViewSnapshot;
  beforeAll(async () => {
    snapshot = await snapshotOf(DDL);
  });

  test("REST serves the list and a page of rows, and nothing that writes", async () => {
    const dir = panel("pure-sql", snapshot);
    const { db } = createSqliteKysely(DDL);
    const stubs = { "@/lib/db": { db }, "next/server": nextServerStub };
    const list = loadGeneratedModule(dir, "app/api/views/route.ts", stubs);
    expect((await list.GET()).body).toMatchObject({ status: "verified", views: [{ id: ID.directory }, { id: ID.counts }] });

    const rowsRoute = loadGeneratedModule(dir, "app/api/views/rows/route.ts", stubs);
    expect(Object.keys(rowsRoute)).toEqual(["GET"]);
    const get = (query: string) => rowsRoute.GET({ url: `http://panel/api/views/rows?${query}` });
    const ok = await get(`view=${encodeURIComponent(ID.directory)}&pageSize=2&sortField=email&sortOrder=asc`);
    expect(ok.status).toBe(200);
    expect(ok.body.records.map((record: { email: string }) => record.email)).toEqual(["ana@example.com", "bo@example.com"]);
    expect((await get(`view=${encodeURIComponent(ID.directory)}&filters=not-json`)).status).toBe(400);
    expect((await get(`view=${encodeURIComponent(ID.directory)}&sortField=nope`)).status).toBe(400);
    expect((await get("view=%2FNope")).status).toBe(404);
  });

  test("tRPC has the same queries, and no mutation", async () => {
    const dir = panel("pure-sql", snapshot, "trpc");
    const { db } = createSqliteKysely(DDL);
    const router = loadGeneratedModule(dir, "server/trpc/routers/views.ts", {
      "@/lib/db": { db },
      "@/server/trpc/init": trpcRouterStub(),
      "@trpc/server": { TRPCError: TRPCErrorStub },
    }).viewsRouter;
    expect(Object.keys(router)).toEqual(["list", "rows"]);
    expect(await router.list.call()).toMatchObject({ status: "verified" });
    expect((await router.rows.call({ id: ID.counts })).records).toHaveLength(3);
    await expect(router.rows.call({ id: "/Nope" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(router.rows.call({ id: ID.counts, sortField: "members" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

test("a view declared in the schema file never becomes a model with CRUD, seed or import entries", () => {
  const dir = generatedProject({ orm: "pure-sql", schema: `${TABLES}\nCREATE VIEW "GoldCustomers" AS SELECT * FROM "Customer" WHERE "tier" = 'gold';\n` });
  expect(fs.readdirSync(path.join(dir, "app", "api", "crud"))).toEqual(["Customer"]);
  expect(fs.readFileSync(path.join(dir, "lib", "parsed-schema.ts"), "utf-8")).not.toMatch(/"name": "GoldCustomers"/);
});
