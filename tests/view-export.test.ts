/**
 * Data Export for view pages (lib/views/export.ts, app/api/views/export/route.ts): a view is an
 * export source of its own, with its verified columns and no key. An export holds every row the
 * page pages through (search, filters and sort), whatever the page size, within the row and byte
 * limits, in CSV, JSON or XLSX; a view whose page was removed can't be exported.
 */
import fs from "fs";
import path from "path";

import { normalizeCatalog } from "../src/metadata/catalog";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import writeParsedViews from "../templates/lib/parsed-views";
import { CATALOG_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-catalog";
import { sqliteCatalogOutput } from "./helpers/catalog-script";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

afterAll(cleanupProjects);

const TABLES = `
CREATE TABLE "Customer" (
  "id" INTEGER PRIMARY KEY,
  "email" TEXT NOT NULL,
  "tier" TEXT NOT NULL,
  "joined" DATETIME NOT NULL,
  "credit" NUMERIC NOT NULL
);
`;

const ROWS = `
INSERT INTO "Customer" VALUES
  (1, 'ana@example.com', 'gold', '2026-01-05 10:00:00', 10),
  (2, 'bo@example.com', 'basic', '2026-02-01 09:30:00', 0),
  (3, 'cy@example.com', 'gold', '2026-02-11 12:00:00', 25),
  (4, 'di@example.com', 'basic', '2026-03-03 08:15:00', 5),
  (5, 'ed@example.com', 'silver', '2026-03-20 17:45:00', 0);
`;

const VIEWS = `
CREATE VIEW "CustomerDirectory" AS SELECT "tier", "email", "joined", "credit" FROM "Customer";
CREATE VIEW "TierCounts" AS SELECT "tier", COUNT(*) AS "members" FROM "Customer" GROUP BY "tier";
`;

const DDL = `${TABLES}${ROWS}${VIEWS}`;
const ID = { directory: "/CustomerDirectory", counts: "/TierCounts" };

async function snapshotOf(ddl: string): Promise<SchemaMetadata.ViewSnapshot> {
  const output = await sqliteCatalogOutput(ddl);
  const line = output.split("\n").find((candidate) => candidate.startsWith(CATALOG_SCRIPT_RESULT_MARKER))!;
  const normalized = normalizeCatalog("sqlite", JSON.parse(line.slice(CATALOG_SCRIPT_RESULT_MARKER.length)).results);
  if (!normalized.ok) throw new Error(normalized.error);
  return { status: "verified", verifiedAt: "2026-12-12T12:00:00.000Z", dialect: "sqlite", views: normalized.catalog.views, unavailable: [] };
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
  credit Decimal
}
`;

function panel(orm: "prisma" | "pure-sql", snapshot: SchemaMetadata.ViewSnapshot): string {
  const dir = generatedProject(orm === "prisma" ? { orm, schema: PRISMA_SCHEMA } : { orm, schema: TABLES });
  generateRestOfApi("rest", dir);
  fs.writeFileSync(path.join(dir, "lib", "parsed-views.ts"), writeParsedViews(snapshot).toString());
  return dir;
}

const authorized = { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) };

function sqlitePrisma(ddl: string, queries: string[] = []) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(":memory:");
  database.exec(ddl);
  const client: any = {
    $queryRawUnsafe: async (query: string, ...params: unknown[]) => {
      queries.push(query);
      return database.prepare(query).all(...params);
    },
    $transaction: async <T>(work: (tx: any) => Promise<T>) => work(client),
  };
  return client;
}

function exportRoute(dir: string, database: Record<string, unknown>) {
  return loadGeneratedModule(dir, "app/api/views/export/route.ts", {
    ...database,
    "next/server": nextServerStub,
    "@/lib/auth/require-auth": authorized,
  });
}

function post(route: any, id: string | null, body: unknown) {
  const url = "http://panel/api/views/export" + (id === null ? "" : "?view=" + encodeURIComponent(id));
  return route.POST({ url, json: async () => body });
}

async function text(res: Response): Promise<string> {
  return Buffer.from(await res.arrayBuffer()).toString("utf-8");
}

const GOLD = { type: "group", combinator: "and", children: [{ field: "tier", operator: "equals", value: "gold" }] };

// Prisma keeps SQLite datetimes as epoch milliseconds, so there view datetimes can't be filtered.
const SINCE_FEB = { type: "group", combinator: "and", children: [{ field: "joined", operator: "gte", value: "2026-02-01T00:00:00.000Z" }] };

let snapshot: SchemaMetadata.ViewSnapshot;
beforeAll(async () => {
  snapshot = await snapshotOf(DDL);
});

describe("view export source", () => {
  test("lists the verified columns in output order, typed from the catalog, with no key", () => {
    const dir = panel("pure-sql", snapshot);
    const { viewExportSource, viewExportType } = loadGeneratedModule(dir, "lib/views/export-source.ts", {});
    if (snapshot.status !== "verified" || !snapshot.views) throw new Error("expected verified views");
    const directory = snapshot.views.find((view) => view.name === "CustomerDirectory")!;
    const source = viewExportSource({
      id: ID.directory,
      schema: null,
      name: directory.name,
      columns: directory.columns.map((column) => ({ name: column.name, type: column.type, kind: null })),
    });
    expect(source).toEqual({
      name: ID.directory,
      columns: [
        { key: "tier", label: "tier", type: "string", visible: true },
        { key: "email", label: "email", type: "string", visible: true },
        { key: "joined", label: "joined", type: "datetime", visible: true },
        { key: "credit", label: "credit", type: "decimal", visible: true },
      ],
      uniqueKey: [],
    });
    expect(viewExportType("varchar(255)")).toBe("string");
    expect(viewExportType("integer[]")).toBe("json");
    expect(viewExportType("int(11) unsigned")).toBe("integer");
    expect(viewExportType("timestamp with time zone")).toBe("datetime");
    expect(viewExportType("uuid")).toBe("uuid");
    expect(viewExportType(null)).toBe("string");
  });
});

describe.each(["pure-sql", "prisma"] as const)("exporting views on a %s panel", (orm) => {
  let route: any;
  const env = { rows: process.env.ACARAJE_EXPORT_MAX_ROWS, bytes: process.env.ACARAJE_EXPORT_MAX_BYTES };

  beforeAll(() => {
    const dir = panel(orm, snapshot);
    const database = orm === "prisma" ? { "@/lib/prisma": { prisma: sqlitePrisma(DDL) } } : { "@/lib/db": { db: createSqliteKysely(DDL).db } };
    route = exportRoute(dir, database);
  });

  afterEach(() => {
    for (const [key, value] of [["ACARAJE_EXPORT_MAX_ROWS", env.rows], ["ACARAJE_EXPORT_MAX_BYTES", env.bytes]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test("exports every matching row with the page's filters and sort, independent of page size", async () => {
    const res = await post(route, ID.directory, { format: "json", filters: GOLD, sortField: "email", sortOrder: "desc", pageSize: 1 });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="CustomerDirectory-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.headers.get("X-Export-Row-Count")).toBe("2");
    expect(JSON.parse(await text(res)).map((row: { email: string }) => row.email)).toEqual(["cy@example.com", "ana@example.com"]);

    const since = await post(route, ID.directory, { format: "json", filters: SINCE_FEB });
    if (orm === "prisma") expect(since.status).toBe(400);
    else expect(JSON.parse(await text(since))).toHaveLength(4);

    // No filters: every row, ordered by tier, then by every other sortable column.
    const all = await post(route, ID.directory, { format: "json", columns: "all" });
    const rows = JSON.parse(await text(all));
    expect(rows.map((row: { email: string }) => row.email)).toEqual([
      "bo@example.com",
      "di@example.com",
      "ana@example.com",
      "cy@example.com",
      "ed@example.com",
    ]);
    expect(Object.keys(rows[0])).toEqual(["tier", "email", "joined", "credit"]);
  });

  test("searches, keeps the table's shown columns in its order, and writes CSV and XLSX", async () => {
    const csv = await post(route, ID.directory, { format: "csv", search: "A@EXAMPLE", columnKeys: ["email", "tier"] });
    expect(csv.status).toBe(200);
    expect(csv.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect((await text(csv)).replace(/^﻿/, "").trim().split(/\r?\n/)).toEqual(["email,tier", "ana@example.com,gold"]);

    const xlsx = await post(route, ID.directory, { format: "xlsx" });
    expect(xlsx.status).toBe(200);
    expect(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString("latin1")).toBe("PK");
  });

  test("exports a keyless aggregate view; a column the catalog gave no type is exported as text", async () => {
    const res = await post(route, ID.counts, { format: "json" });
    expect(JSON.parse(await text(res))).toEqual([
      { tier: "basic", members: "2" },
      { tier: "gold", members: "2" },
      { tier: "silver", members: "1" },
    ]);
  });

  test("previews the count and refuses results over the row or byte limit", async () => {
    process.env.ACARAJE_EXPORT_MAX_ROWS = "3";
    expect((await post(route, ID.directory, { format: "csv", preview: true })).body).toEqual({ matching: 5, limit: 3 });
    const over = await post(route, ID.directory, { format: "csv" });
    expect(over.status).toBe(422);
    expect(over.body).toMatchObject({ code: "row-limit", details: { limit: 3 } });
    expect((await post(route, ID.directory, { format: "csv", filters: GOLD })).status).toBe(200);

    delete process.env.ACARAJE_EXPORT_MAX_ROWS;
    process.env.ACARAJE_EXPORT_MAX_BYTES = "40";
    const large = await post(route, ID.directory, { format: "json" });
    expect(large.status).toBe(422);
    expect(large.body).toMatchObject({ code: "byte-limit" });
  });

  test("refuses unknown views, missing ids and columns, filters or sorts outside the view", async () => {
    expect(await post(route, "/Customer", { format: "csv" })).toEqual({ status: 404, body: { error: "View not found", code: "invalid-request" } });
    expect((await post(route, null, { format: "csv" })).status).toBe(400);
    expect((await post(route, ID.directory, { format: "pdf" })).status).toBe(400);
    expect((await post(route, ID.directory, { format: "csv", columnKeys: ["id"] })).body.error).toContain('"id" is not a column');
    expect((await post(route, ID.counts, { format: "csv", sortField: "members" })).body.error).toBe('Field "members" cannot be sorted');
    const filterOnId = { type: "group", combinator: "and", children: [{ field: "id", operator: "equals", value: "1" }] };
    expect((await post(route, ID.directory, { format: "csv", filters: filterOnId })).status).toBe(400);
  });
});

test("a view whose page was removed can't be exported", async () => {
  const dir = panel("pure-sql", snapshot);
  fs.writeFileSync(path.join(dir, "acaraje.views.json"), JSON.stringify({ removed: [ID.counts] }));
  const route = exportRoute(dir, { "@/lib/db": { db: createSqliteKysely(DDL).db } });
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    expect((await post(route, ID.counts, { format: "csv" })).status).toBe(404);
    expect((await post(route, ID.directory, { format: "csv" })).status).toBe(200);
  } finally {
    process.chdir(cwd);
  }
});

test("a name that is no longer a view is refused, never read", async () => {
  const replaced = `${TABLES}${ROWS}CREATE TABLE "CustomerDirectory" ("tier" TEXT, "email" TEXT, "joined" DATETIME, "credit" NUMERIC);
INSERT INTO "CustomerDirectory" VALUES ('secret', 'x@example.com', '2026-01-01 00:00:00', 1);`;
  const dir = panel("pure-sql", snapshot);
  const route = exportRoute(dir, { "@/lib/db": { db: createSqliteKysely(replaced).db } });
  const res = await post(route, ID.directory, { format: "json" });
  expect(res.status).toBe(409);
  expect(res.body.error).toContain("is no longer a view");
  expect((await post(route, ID.directory, { format: "json", preview: true })).status).toBe(409);
});

test.each(["prisma", "pure-sql"] as const)("a large over-budget view is measured before its values are selected (%s)", async (orm) => {
  const largeDdl = `CREATE TABLE LargeRows (id INTEGER PRIMARY KEY, payload TEXT NOT NULL);
INSERT INTO LargeRows VALUES (1, printf('%2097152d', 0)), (2, printf('%2097152d', 0));
CREATE VIEW LargeExport AS SELECT payload FROM LargeRows;`;
  const largeSnapshot = await snapshotOf(largeDdl);
  const dir = panel(orm, largeSnapshot);
  const queries: string[] = [];
  const database = orm === "prisma"
    ? { "@/lib/prisma": { prisma: sqlitePrisma(largeDdl, queries) } }
    : { "@/lib/db": { db: createSqliteKysely(largeDdl, queries).db } };
  const route = exportRoute(dir, database);
  const previous = process.env.ACARAJE_EXPORT_MAX_BYTES;
  process.env.ACARAJE_EXPORT_MAX_BYTES = "1024";
  try {
    const response = await post(route, "/LargeExport", { format: "csv" });
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: "byte-limit" });
    expect(queries.some((query) => /length\s*\(/i.test(query))).toBe(true);
    expect(queries.some((query) => /SELECT\s+"v"\."payload"/i.test(query))).toBe(false);
  } finally {
    if (previous === undefined) delete process.env.ACARAJE_EXPORT_MAX_BYTES;
    else process.env.ACARAJE_EXPORT_MAX_BYTES = previous;
  }
});
