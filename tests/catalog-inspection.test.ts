/**
 * Reading the installed schema: scripts/acaraje-catalog.ts runs each dialect's fixed catalog
 * SELECTs through the panel's own client (with fallbacks for older servers) and keeps credentials
 * out of its errors; normalizeCatalog turns the raw rows into tables with ordered composite keys,
 * referential actions, CHECKs and indexes, plus routines identified by schema and signature and
 * ordinary views with their output columns, definitions and dependencies, and records what the
 * dialect can't report or the user can't read.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { CATALOG_QUERIES, QueryResults, normalizeCatalog } from "../src/metadata/catalog";
import { CATALOG_SCRIPT, catalogDialect, inspectCatalog, redactCredentials, writeCatalogScriptFile } from "../src/metadata/inspect";
import { NodeRunner } from "../src/shared/project-script";
import { CATALOG_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-catalog";
import { loadGeneratedModule } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-catalog-"));
  tmpDirs.push(dir);
  return dir;
}

function withTsx(dir: string = tmp()): string {
  fs.mkdirSync(path.join(dir, "node_modules", "tsx", "dist"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "package.json"), JSON.stringify({ bin: { tsx: "./dist/cli.mjs" } }));
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), "");
  return dir;
}

/** Runs the generated script's `inspect` in-process and returns the result line it printed. */
async function runGeneratedScript(dir: string, stubs: Record<string, unknown>): Promise<any> {
  const output: string[] = [];
  const argv = process.argv;
  const write = process.stdout.write;
  const exit = process.exit;
  const loadEnvFile = process.loadEnvFile;
  try {
    const exited = new Promise<void>((resolve) => {
      process.exit = ((() => resolve()) as unknown) as typeof process.exit;
    });
    process.argv = ["node", CATALOG_SCRIPT, "inspect"];
    // The script exits from the write callback, once its result is written.
    process.stdout.write = ((chunk: string, callback?: () => void) => {
      output.push(String(chunk));
      callback?.();
      return true;
    }) as typeof process.stdout.write;
    process.loadEnvFile = () => {
      throw new Error("no .env");
    };
    loadGeneratedModule(dir, CATALOG_SCRIPT, stubs);
    await exited;
  } finally {
    process.argv = argv;
    process.stdout.write = write;
    process.exit = exit;
    process.loadEnvFile = loadEnvFile;
  }
  const line = output.join("").split("\n").find((candidate) => candidate.startsWith(CATALOG_SCRIPT_RESULT_MARKER));
  return JSON.parse(line!.slice(CATALOG_SCRIPT_RESULT_MARKER.length));
}

const SQLITE_SCHEMA = `
CREATE TABLE "Tenant" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "slug" TEXT NOT NULL UNIQUE);
CREATE TABLE "Customer" (
  "tenantId" INTEGER NOT NULL REFERENCES "Tenant"("id") ON DELETE CASCADE,
  "id" INTEGER NOT NULL,
  "email" TEXT NOT NULL CHECK ("email" <> ''),
  "score" REAL DEFAULT 0,
  "label" TEXT GENERATED ALWAYS AS ("email" || '!') VIRTUAL,
  CONSTRAINT "Customer_pkey" PRIMARY KEY ("tenantId", "id")
);
CREATE TABLE "Order" (
  "id" INTEGER PRIMARY KEY,
  "tenantId" INTEGER NOT NULL,
  "customerId" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  CONSTRAINT "Order_customer_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "Customer" ("tenantId", "id") ON DELETE RESTRICT
);
CREATE INDEX "Customer_lower_email" ON "Customer" (lower("email"), "id" DESC);
CREATE UNIQUE INDEX "Order_open" ON "Order" ("tenantId", "status") WHERE "status" <> 'closed';
CREATE VIEW "OpenOrder" AS SELECT o."id", c."email", o."status" || '!' AS "flag" FROM "Order" o
  JOIN "Customer" c ON c."tenantId" = o."tenantId" AND c."id" = o."customerId" WHERE o."status" <> 'closed';
`;

describe("scripts/acaraje-catalog.ts on SQLite", () => {
  let catalog: SchemaMetadata.Catalog;

  beforeAll(async () => {
    const dir = tmp();
    writeCatalogScriptFile("sqlite", "pure-sql", dir);
    const { db } = createSqliteKysely(SQLITE_SCHEMA);
    const result = await runGeneratedScript(dir, { "@/lib/db": { db } });
    expect(result).toMatchObject({ ok: true, dialect: "sqlite" });
    const normalized = normalizeCatalog("sqlite", result.results);
    if (!normalized.ok) throw new Error(normalized.error);
    catalog = normalized.catalog;
  });

  const table = (name: string) => catalog.tables.find((t) => t.name === name)!;

  test("reads every table with its columns", () => {
    expect(catalog.tables.map((t) => t.name).sort()).toEqual(["Customer", "Order", "Tenant"]);
    expect(table("Customer").columns).toEqual([
      { name: "tenantId", field: null, type: "INTEGER", nullable: false, default: null, generated: null, autoIncrement: false },
      { name: "id", field: null, type: "INTEGER", nullable: false, default: null, generated: null, autoIncrement: false },
      { name: "email", field: null, type: "TEXT", nullable: false, default: null, generated: null, autoIncrement: false },
      { name: "score", field: null, type: "REAL", nullable: true, default: "0", generated: null, autoIncrement: false },
      { name: "label", field: null, type: "TEXT", nullable: true, default: null, generated: `"email" || '!'`, autoIncrement: false },
    ]);
    expect(table("Tenant").columns[0]).toMatchObject({ name: "id", autoIncrement: true });
  });

  test("keeps composite keys ordered and named", () => {
    expect(table("Customer").primaryKey).toEqual({ name: "Customer_pkey", columns: ["tenantId", "id"] });
    expect(table("Tenant").uniques).toEqual([{ name: null, columns: ["slug"] }]);
  });

  test("groups composite foreign keys with their actions", () => {
    expect(table("Order").foreignKeys).toEqual([
      {
        name: "Order_customer_fkey",
        columns: ["tenantId", "customerId"],
        references: { schema: null, table: "Customer", columns: ["tenantId", "id"] },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
    ]);
    expect(table("Customer").foreignKeys[0]).toMatchObject({ columns: ["tenantId"], onDelete: "CASCADE" });
  });

  test("reads CHECKs, index expressions, ordering and predicates from the installed definitions", () => {
    expect(table("Customer").checks).toEqual([{ name: null, column: "email", expression: `"email" <> ''` }]);
    expect(table("Customer").indexes).toEqual([
      {
        name: "Customer_lower_email",
        unique: false,
        columns: [
          { column: null, expression: `lower("email")`, direction: null },
          { column: "id", expression: null, direction: "DESC" },
        ],
        predicate: null,
        method: null,
      },
    ]);
    expect(table("Order").indexes[0]).toMatchObject({ unique: true, predicate: `"status" <> 'closed'` });
  });

  test("reports routines, view dependencies and view keys as unsupported", () => {
    expect(catalog.routines).toBeNull();
    expect(catalog.unavailable).toEqual([
      { section: "routines", kind: "unsupported", reason: "SQLite has no stored functions or procedures." },
      { section: "view-dependencies", kind: "unsupported", reason: "SQLite doesn't record which tables or views a view reads." },
      { section: "view-keys", kind: "unsupported", reason: "Views have no primary or unique key in the database catalog, so their rows have no identity." },
    ]);
  });

  test("lists ordinary views, apart from tables, with their output columns and installed definition", () => {
    expect(catalog.views).toEqual([
      {
        id: "/OpenOrder",
        schema: null,
        name: "OpenOrder",
        columns: [
          { name: "id", type: "INTEGER", nullable: null },
          { name: "email", type: "TEXT", nullable: null },
          // An expression has no declared type.
          { name: "flag", type: null, nullable: null },
        ],
        definition: expect.stringMatching(/^CREATE VIEW "OpenOrder" AS SELECT o\."id"/),
        dependsOn: null,
        settings: { options: [], definer: null, security: null, checkOption: null, algorithm: null, triggers: [], keptOnlyInPlace: [] },
      },
    ]);
  });
});

test("a SQLite view whose table was dropped leaves the views unreadable and the tables verified", async () => {
  const dir = tmp();
  writeCatalogScriptFile("sqlite", "pure-sql", dir);
  const { db } = createSqliteKysely(`
CREATE TABLE "Kept" ("id" INTEGER PRIMARY KEY);
CREATE TABLE "Gone" ("id" INTEGER PRIMARY KEY);
CREATE VIEW "KeptIds" AS SELECT "id" FROM "Kept";
CREATE VIEW "GoneIds" AS SELECT "id" FROM "Gone";
DROP TABLE "Gone";`);
  const result = await runGeneratedScript(dir, { "@/lib/db": { db } });
  const normalized = normalizeCatalog("sqlite", result.results);
  if (!normalized.ok) throw new Error(normalized.error);
  expect(normalized.catalog.tables.map((t) => t.name)).toEqual(["Kept"]);
  expect(normalized.catalog.views).toBeNull();
  expect(normalized.catalog.unavailable).toContainEqual({ section: "views", kind: "inaccessible", reason: expect.stringContaining("no such table") });
});

test("the generated script runs only SELECTs, through the Prisma client in Prisma panels", async () => {
  const dir = tmp();
  writeCatalogScriptFile("postgresql", "prisma", dir);
  const queries: string[] = [];
  const prisma = {
    $queryRawUnsafe: async (sql: string) => {
      queries.push(sql);
      if (sql.includes("pg_proc")) throw new Error("permission denied for postgresql://admin:secret@db/app");
      return [{ n: 1n }];
    },
    $disconnect: async () => undefined,
  };
  const result = await runGeneratedScript(dir, { "@/lib/prisma": { prisma } });

  expect(queries.length).toBe(Object.keys(CATALOG_QUERIES.postgresql).length);
  for (const sql of queries) expect(sql.trimStart()).toMatch(/^SELECT\b/);
  expect(result.results.columns).toEqual({ rows: [{ n: "1" }] });
  expect(result.results.routines.error).toBe("permission denied for postgresql://[redacted]@db/app");
});

test("a query falls back to an older server's form", async () => {
  const dir = tmp();
  writeCatalogScriptFile("mysql", "pure-sql", dir);
  const ran: string[] = [];
  const db = {};
  const kysely = {
    sql: {
      raw: (sql: string) => ({
        execute: async () => {
          ran.push(sql);
          if (sql.includes("EXPRESSION AS expression")) throw new Error("Unknown column 'EXPRESSION'");
          return { rows: [] };
        },
      }),
    },
  };
  const result = await runGeneratedScript(dir, { "@/lib/db": { db: Object.assign(db, { destroy: async () => undefined }) }, kysely });
  expect(result.results.indexes).toEqual({ rows: [] });
  expect(ran.filter((sql) => sql.includes("information_schema.STATISTICS"))).toHaveLength(2);
});

describe("PostgreSQL catalog rows", () => {
  const results: QueryResults = {
    searchPath: { rows: [{ schemas: JSON.stringify(["public"]) }] },
    columns: {
      rows: [
        { schema_name: "public", table_name: "orders", column_name: "id", position: 1, data_type: "integer", nullable: false, default_value: null, generated: null, is_identity: true },
        { schema_name: "public", table_name: "orders", column_name: "tenant_id", position: 2, data_type: "integer", nullable: false, default_value: null, generated: null, is_identity: false },
        { schema_name: "public", table_name: "orders", column_name: "customer_id", position: 3, data_type: "bigint", nullable: false, default_value: null, generated: null, is_identity: false },
        { schema_name: "public", table_name: "orders", column_name: "total", position: 4, data_type: "numeric(10,2)", nullable: true, default_value: "0", generated: null, is_identity: false },
        { schema_name: "public", table_name: "orders", column_name: "doubled", position: 5, data_type: "numeric", nullable: true, default_value: null, generated: "(total * (2)::numeric)", is_identity: false },
        { schema_name: "public", table_name: "customers", column_name: "id", position: 1, data_type: "bigint", nullable: false, default_value: "nextval('customers_id_seq'::regclass)", generated: null, is_identity: false },
      ],
    },
    constraints: {
      rows: [
        { schema_name: "public", table_name: "orders", constraint_name: "orders_pkey", kind: "p", columns: '["id"]', ref_schema: null, ref_table: null, ref_columns: "[]", on_delete: " ", on_update: " ", definition: "PRIMARY KEY (id)" },
        { schema_name: "public", table_name: "orders", constraint_name: "orders_customer_fkey", kind: "f", columns: '["tenant_id","customer_id"]', ref_schema: "public", ref_table: "customers", ref_columns: '["tenant_id","id"]', on_delete: "r", on_update: "a", definition: "FOREIGN KEY ..." },
        { schema_name: "public", table_name: "orders", constraint_name: "orders_total_check", kind: "c", columns: '["total"]', ref_schema: null, ref_table: null, ref_columns: "[]", on_delete: " ", on_update: " ", definition: "CHECK ((total >= (0)::numeric)) NOT VALID" },
        { schema_name: "public", table_name: "orders", constraint_name: "orders_tenant_total_key", kind: "u", columns: '["tenant_id","total"]', ref_schema: null, ref_table: null, ref_columns: "[]", on_delete: " ", on_update: " ", definition: "UNIQUE (tenant_id, total)" },
      ],
    },
    indexes: {
      rows: [
        {
          schema_name: "public",
          table_name: "orders",
          index_name: "orders_open",
          is_unique: false,
          method: "btree",
          predicate: "(total > (0)::numeric)",
          elements: JSON.stringify([
            { text: "tenant_id", attnum: 2, desc: false },
            { text: "lower((id)::text)", attnum: 0, desc: true },
          ]),
        },
      ],
    },
    routines: {
      rows: [
        { schema_name: "public", routine_name: "double_amount", kind: "f", identity_arguments: "amount numeric", returns: "numeric", language: "sql", argument_names: '["amount"]', argument_modes: "[]", argument_types: '["numeric"]', definition: "CREATE OR REPLACE FUNCTION public.double_amount(amount numeric) ..." },
        { schema_name: "public", routine_name: "double_amount", kind: "f", identity_arguments: "amount integer", returns: "integer", language: "sql", argument_names: '["amount"]', argument_modes: "[]", argument_types: '["integer"]', definition: "CREATE OR REPLACE FUNCTION public.double_amount(amount integer) ..." },
        { schema_name: "billing", routine_name: "close_month", kind: "p", identity_arguments: "IN month date, INOUT closed integer", returns: null, language: "plpgsql", argument_names: '["month","closed"]', argument_modes: '["i","b"]', argument_types: '["date","integer"]', definition: "CREATE OR REPLACE PROCEDURE billing.close_month(...)" },
        { schema_name: "public", routine_name: "total_sum", kind: "a", identity_arguments: "numeric", returns: "numeric", language: "internal", argument_names: "[]", argument_modes: "[]", argument_types: '["numeric"]', definition: null },
      ],
    },
    views: {
      rows: [
        { schema_name: "public", view_name: "open_orders", definition: " SELECT o.id,\n    o.total\n   FROM orders o\n  WHERE o.total > 0::numeric;" },
        { schema_name: "reports", view_name: "big orders", definition: null },
      ],
    },
    viewColumns: {
      rows: [
        { schema_name: "public", view_name: "open_orders", column_name: "total", position: 2, data_type: "numeric(10,2)" },
        { schema_name: "public", view_name: "open_orders", column_name: "id", position: 1, data_type: "integer" },
        { schema_name: "reports", view_name: "big orders", column_name: "id", position: 1, data_type: "integer" },
      ],
    },
    viewDependencies: {
      rows: [
        { schema_name: "public", view_name: "open_orders", ref_schema: "public", ref_name: "orders", ref_kind: "r" },
        { schema_name: "reports", view_name: "big orders", ref_schema: "public", ref_name: "open_orders", ref_kind: "v" },
        { schema_name: "reports", view_name: "big orders", ref_schema: "reports", ref_name: "monthly", ref_kind: "m" },
      ],
    },
    viewSettings: {
      rows: [
        { schema_name: "public", view_name: "open_orders", options: "[]", granted: false, other_owner: false, triggers: "[]", rules: false, commented: false, column_defaults: false },
        {
          schema_name: "reports",
          view_name: "big orders",
          options: '["security_barrier=true"]',
          granted: true,
          other_owner: true,
          triggers: '["big_orders_insert"]',
          rules: false,
          commented: true,
          column_defaults: false,
        },
      ],
    },
  };
  const normalized = normalizeCatalog("postgresql", results);
  if (!normalized.ok) throw new Error(normalized.error);
  const { catalog } = normalized;
  const orders = catalog.tables.find((t) => t.name === "orders")!;

  test("reads columns, identities, sequences and generated expressions", () => {
    expect(orders.schema).toBe("public");
    expect(orders.columns[0]).toMatchObject({ name: "id", autoIncrement: true });
    expect(orders.columns[4]).toMatchObject({ generated: "(total * (2)::numeric)", default: null });
    expect(catalog.tables.find((t) => t.name === "customers")!.columns[0].autoIncrement).toBe(true);
  });

  test("reads keys, composite foreign keys with actions, and CHECK expressions", () => {
    expect(orders.primaryKey).toEqual({ name: "orders_pkey", columns: ["id"] });
    expect(orders.uniques).toEqual([{ name: "orders_tenant_total_key", columns: ["tenant_id", "total"] }]);
    expect(orders.foreignKeys).toEqual([
      {
        name: "orders_customer_fkey",
        columns: ["tenant_id", "customer_id"],
        references: { schema: "public", table: "customers", columns: ["tenant_id", "id"] },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
    ]);
    expect(orders.checks).toEqual([{ name: "orders_total_check", column: null, expression: "total >= (0)::numeric" }]);
  });

  test("reads index columns, expressions, ordering, method and predicate", () => {
    expect(orders.indexes).toEqual([
      {
        name: "orders_open",
        unique: false,
        columns: [
          { column: "tenant_id", expression: null, direction: null },
          { column: null, expression: "lower((id)::text)", direction: "DESC" },
        ],
        predicate: "(total > (0)::numeric)",
        method: "btree",
      },
    ]);
  });

  test("tells overloads apart by schema and signature", () => {
    const routines = catalog.routines!;
    expect(routines.map((r) => r.signature)).toEqual([
      "double_amount(amount numeric)",
      "double_amount(amount integer)",
      "close_month(IN month date, INOUT closed integer)",
      "total_sum(numeric)",
    ]);
    expect(new Set(routines.map((r) => r.id)).size).toBe(4);
    expect(routines[2]).toMatchObject({
      schema: "billing",
      kind: "procedure",
      returns: null,
      language: "plpgsql",
      parameters: [
        { name: "month", type: "date", mode: "IN" },
        { name: "closed", type: "integer", mode: "INOUT" },
      ],
    });
    expect(routines[3]).toMatchObject({ kind: "aggregate", definition: null });
  });

  test("an unreadable routine catalog leaves the tables verified", () => {
    const partial = normalizeCatalog("postgresql", { ...results, routines: { error: "permission denied for table pg_proc" } });
    expect(partial.ok).toBe(true);
    if (!partial.ok) return;
    expect(partial.catalog.routines).toBeNull();
    expect(partial.catalog.unavailable).toEqual([
      { section: "view-keys", kind: "unsupported", reason: expect.any(String) },
      { section: "routines", kind: "inaccessible", reason: "permission denied for table pg_proc" },
      { section: "view-definitions", kind: "inaccessible", reason: expect.stringContaining("only to its owner") },
    ]);
    expect(partial.catalog.tables.length).toBe(2);
  });

  test("lists views by schema and name with ordered columns, dependencies and the definitions the role may read", () => {
    expect(catalog.views).toEqual([
      {
        id: "public/open_orders",
        schema: "public",
        name: "open_orders",
        columns: [
          { name: "id", type: "integer", nullable: null },
          { name: "total", type: "numeric(10,2)", nullable: null },
        ],
        definition: " SELECT o.id,\n    o.total\n   FROM orders o\n  WHERE o.total > 0::numeric;",
        dependsOn: [{ schema: "public", name: "orders", kind: "table" }],
        settings: { options: [], definer: null, security: null, checkOption: null, algorithm: null, triggers: [], keptOnlyInPlace: [] },
      },
      {
        id: "reports/big%20orders",
        schema: "reports",
        name: "big orders",
        columns: [{ name: "id", type: "integer", nullable: null }],
        definition: null,
        dependsOn: [
          { schema: "public", name: "open_orders", kind: "view" },
          { schema: "reports", name: "monthly", kind: "materialized-view" },
        ],
        settings: {
          options: ["security_barrier=true"],
          definer: null,
          security: null,
          checkOption: null,
          algorithm: null,
          triggers: [{ name: "big_orders_insert", definition: null }],
          keptOnlyInPlace: ["privileges granted on it", "comments", "its owner (role)"],
        },
      },
    ]);
    expect(catalog.unavailable).toEqual([
      { section: "view-keys", kind: "unsupported", reason: expect.any(String) },
      { section: "view-definitions", kind: "inaccessible", reason: expect.stringContaining("only to its owner") },
    ]);
  });

  test("unreadable views leave the tables verified, and unreadable dependencies leave the views listed", () => {
    const noViews = normalizeCatalog("postgresql", { ...results, viewColumns: { error: "permission denied for table pg_attribute" } });
    if (!noViews.ok) throw new Error(noViews.error);
    expect(noViews.catalog.views).toBeNull();
    expect(noViews.catalog.tables.length).toBe(2);
    expect(noViews.catalog.unavailable).toContainEqual({ section: "views", kind: "inaccessible", reason: "permission denied for table pg_attribute" });

    const noDependencies = normalizeCatalog("postgresql", { ...results, viewDependencies: { error: "permission denied for table pg_depend" } });
    if (!noDependencies.ok) throw new Error(noDependencies.error);
    expect(noDependencies.catalog.views!.map((view) => view.dependsOn)).toEqual([null, null]);
    expect(noDependencies.catalog.unavailable).toContainEqual({ section: "view-dependencies", kind: "inaccessible", reason: "permission denied for table pg_depend" });

    // Unknown settings leave the views listed; an edit of one is then refused.
    const noSettings = normalizeCatalog("postgresql", { ...results, viewSettings: { error: "permission denied for table pg_trigger" } });
    if (!noSettings.ok) throw new Error(noSettings.error);
    expect(noSettings.catalog.views!.map((view) => view.settings)).toEqual([null, null]);
    expect(noSettings.catalog.unavailable).toContainEqual({ section: "view-settings", kind: "inaccessible", reason: "permission denied for table pg_trigger" });
  });

  test("a failed table query makes the catalog unverifiable", () => {
    expect(normalizeCatalog("postgresql", { ...results, indexes: { error: "timeout" } })).toEqual({
      ok: false,
      error: "reading the indexes catalog failed: timeout",
    });
  });
});

describe("MySQL catalog rows", () => {
  const results: QueryResults = {
    columns: {
      rows: [
        { schema_name: "shop", table_name: "orders", column_name: "id", position: 1, data_type: "int unsigned", is_nullable: "NO", default_value: null, extra: "auto_increment", generated: "" },
        { schema_name: "shop", table_name: "orders", column_name: "tenant_id", position: 2, data_type: "int", is_nullable: "NO", default_value: null, extra: "", generated: "" },
        { schema_name: "shop", table_name: "orders", column_name: "customer_id", position: 3, data_type: "int", is_nullable: "NO", default_value: null, extra: "", generated: "" },
        { schema_name: "shop", table_name: "orders", column_name: "total", position: 4, data_type: "decimal(10,2)", is_nullable: "YES", default_value: "0.00", extra: "", generated: "" },
        { schema_name: "shop", table_name: "orders", column_name: "doubled", position: 5, data_type: "decimal(12,2)", is_nullable: "YES", default_value: null, extra: "VIRTUAL GENERATED", generated: "(`total` * 2)" },
      ],
    },
    keys: {
      rows: [
        { schema_name: "shop", table_name: "orders", constraint_name: "PRIMARY", kind: "PRIMARY KEY", column_name: "id", position: 1 },
        { schema_name: "shop", table_name: "orders", constraint_name: "orders_customer_fk", kind: "FOREIGN KEY", column_name: "customer_id", position: 2, ref_schema: "shop", ref_table: "customers", ref_column: "id", on_delete: "CASCADE", on_update: "RESTRICT" },
        { schema_name: "shop", table_name: "orders", constraint_name: "orders_customer_fk", kind: "FOREIGN KEY", column_name: "tenant_id", position: 1, ref_schema: "shop", ref_table: "customers", ref_column: "tenant_id", on_delete: "CASCADE", on_update: "RESTRICT" },
        { schema_name: "shop", table_name: "orders", constraint_name: "orders_tenant_total", kind: "UNIQUE", column_name: "tenant_id", position: 1 },
        { schema_name: "shop", table_name: "orders", constraint_name: "orders_tenant_total", kind: "UNIQUE", column_name: "total", position: 2 },
      ],
    },
    checks: { error: "Table 'information_schema.CHECK_CONSTRAINTS' doesn't exist" },
    indexes: {
      rows: [
        { schema_name: "shop", table_name: "orders", index_name: "PRIMARY", non_unique: 0, position: 1, column_name: "id", collation: "A", method: "BTREE" },
        { schema_name: "shop", table_name: "orders", index_name: "orders_tenant_total", non_unique: 0, position: 1, column_name: "tenant_id", collation: "A", method: "BTREE" },
        { schema_name: "shop", table_name: "orders", index_name: "orders_customer_fk", non_unique: 1, position: 1, column_name: "tenant_id", collation: "A", method: "BTREE" },
        { schema_name: "shop", table_name: "orders", index_name: "orders_total_desc", non_unique: 1, position: 2, column_name: null, expression: "(`total` * 2)", collation: "A", method: "BTREE" },
        { schema_name: "shop", table_name: "orders", index_name: "orders_total_desc", non_unique: 1, position: 1, column_name: "total", collation: "D", method: "BTREE" },
      ],
    },
    routines: {
      rows: [
        { schema_name: "shop", routine_name: "order_total", specific_name: "order_total", kind: "FUNCTION", returns: "decimal(10,2)", language: "SQL", definition: "RETURN (SELECT ...)" },
        { schema_name: "shop", routine_name: "close_orders", specific_name: "close_orders", kind: "PROCEDURE", returns: "", language: "SQL", definition: null },
      ],
    },
    parameters: {
      rows: [
        { schema_name: "shop", specific_name: "order_total", kind: "FUNCTION", position: 1, mode: null, parameter_name: "order_id", data_type: "int" },
        { schema_name: "shop", specific_name: "close_orders", kind: "PROCEDURE", position: 2, mode: "OUT", parameter_name: "closed", data_type: "int" },
        { schema_name: "shop", specific_name: "close_orders", kind: "PROCEDURE", position: 1, mode: "IN", parameter_name: "before", data_type: "date" },
      ],
    },
    views: {
      rows: [
        { schema_name: "shop", view_name: "order_totals", definition: "select `shop`.`orders`.`id` AS `id`,`shop`.`orders`.`total` AS `total` from `shop`.`orders`" },
        { schema_name: "shop", view_name: "secret_totals", definition: "" },
      ],
    },
    viewColumns: {
      rows: [
        { schema_name: "shop", view_name: "order_totals", column_name: "id", position: 1, data_type: "int unsigned", is_nullable: "NO" },
        { schema_name: "shop", view_name: "order_totals", column_name: "total", position: 2, data_type: "decimal(10,2)", is_nullable: "YES" },
      ],
    },
    viewDependencies: { error: "Unknown table 'VIEW_TABLE_USAGE' in information_schema" },
    viewSettings: {
      rows: [
        { schema_name: "shop", view_name: "order_totals", definer: "report@%", security_type: "INVOKER", check_option: "LOCAL" },
        { schema_name: "shop", view_name: "secret_totals", definer: "root@localhost", security_type: "DEFINER", check_option: "NONE" },
      ],
    },
    // Run by the catalog script with SHOW CREATE VIEW; null where it wasn't shown.
    viewAlgorithms: {
      rows: [
        { schema_name: "shop", view_name: "order_totals", algorithm: "MERGE" },
        { schema_name: "shop", view_name: "secret_totals", algorithm: null },
      ],
    },
  };
  const normalized = normalizeCatalog("mysql", results);
  if (!normalized.ok) throw new Error(normalized.error);
  const { catalog } = normalized;
  const orders = catalog.tables[0];

  test("reads columns, auto-increment and generated columns", () => {
    expect(orders.columns.map((c) => [c.name, c.type, c.nullable, c.default, c.generated, c.autoIncrement])).toEqual([
      ["id", "int unsigned", false, null, null, true],
      ["tenant_id", "int", false, null, null, false],
      ["customer_id", "int", false, null, null, false],
      ["total", "decimal(10,2)", true, "0.00", null, false],
      ["doubled", "decimal(12,2)", true, null, "(`total` * 2)", false],
    ]);
  });

  test("groups keys in key order and keeps foreign key actions", () => {
    expect(orders.primaryKey).toEqual({ name: "PRIMARY", columns: ["id"] });
    expect(orders.uniques).toEqual([{ name: "orders_tenant_total", columns: ["tenant_id", "total"] }]);
    expect(orders.foreignKeys).toEqual([
      {
        name: "orders_customer_fk",
        columns: ["tenant_id", "customer_id"],
        references: { schema: "shop", table: "customers", columns: ["tenant_id", "id"] },
        onDelete: "CASCADE",
        onUpdate: "RESTRICT",
      },
    ]);
  });

  test("lists only the indexes that aren't keys, with expressions and ordering", () => {
    expect(orders.indexes).toEqual([
      {
        name: "orders_total_desc",
        unique: false,
        columns: [
          { column: "total", expression: null, direction: "DESC" },
          { column: null, expression: "`total` * 2", direction: null },
        ],
        predicate: null,
        method: "BTREE",
      },
    ]);
  });

  test("marks CHECKs unsupported on servers without them and hidden routine definitions as inaccessible", () => {
    expect(catalog.unavailable.map((u) => [u.section, u.kind])).toEqual([
      ["view-keys", "unsupported"],
      ["checks", "unsupported"],
      ["routine-definitions", "inaccessible"],
      ["view-dependencies", "unsupported"],
      ["view-definitions", "inaccessible"],
    ]);
    expect(catalog.routines!.map((r) => [r.kind, r.signature, r.returns, r.definition])).toEqual([
      ["function", "order_total(int)", "decimal(10,2)", "RETURN (SELECT ...)"],
      ["procedure", "close_orders(date, int)", null, null],
    ]);
    expect(catalog.routines![1].parameters).toEqual([
      { name: "before", type: "date", mode: "IN" },
      { name: "closed", type: "int", mode: "OUT" },
    ]);
  });

  test("reads view columns with the nullability MySQL derives, and hides definitions it withholds", () => {
    expect(catalog.views).toEqual([
      {
        id: "shop/order_totals",
        schema: "shop",
        name: "order_totals",
        columns: [
          { name: "id", type: "int unsigned", nullable: false },
          { name: "total", type: "decimal(10,2)", nullable: true },
        ],
        definition: "select `shop`.`orders`.`id` AS `id`,`shop`.`orders`.`total` AS `total` from `shop`.`orders`",
        dependsOn: null,
        settings: { options: [], definer: "report@%", security: "INVOKER", checkOption: "LOCAL", algorithm: "MERGE", triggers: [], keptOnlyInPlace: [] },
      },
      // MySQL lists an invalid view (one reading a dropped table, say) in VIEWS but gives it no columns.
      {
        id: "shop/secret_totals",
        schema: "shop",
        name: "secret_totals",
        columns: [],
        definition: null,
        dependsOn: null,
        settings: { options: [], definer: "root@localhost", security: "DEFINER", checkOption: "NONE", algorithm: null, triggers: [], keptOnlyInPlace: [] },
      },
    ]);
    expect(catalog.unavailable.find((u) => u.section === "view-dependencies")!.reason).toContain("MySQL before 8.0.13");
  });
});

describe("inspectCatalog", () => {
  const scriptOutput = (line: unknown): NodeRunner => () => ({
    exitCode: 0,
    stdout: `some driver log\n${CATALOG_SCRIPT_RESULT_MARKER}${JSON.stringify(line)}\n`,
    stderr: "",
  });

  test("normalizes what the project's script printed", () => {
    const dir = withTsx();
    const result = inspectCatalog("sqlite", {
      baseDir: dir,
      run: scriptOutput({ ok: true, dialect: "sqlite", results: { objects: { rows: [] }, columns: { rows: [] }, foreignKeys: { rows: [] }, indexes: { rows: [] } } }),
    });
    expect(result).toEqual({
      ok: true,
      catalog: {
        dialect: "sqlite",
        tables: [],
        routines: null,
        // An older script runs no view query, so the views are unreadable rather than absent.
        views: null,
        unavailable: [
          expect.objectContaining({ section: "routines" }),
          expect.objectContaining({ section: "view-dependencies" }),
          expect.objectContaining({ section: "view-keys" }),
          expect.objectContaining({ section: "views", kind: "inaccessible" }),
        ],
      },
    });
  });

  test("refuses a catalog of another dialect", () => {
    const result = inspectCatalog("postgresql", { baseDir: withTsx(), run: scriptOutput({ ok: true, dialect: "mysql", results: {} }) });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("inspected a mysql database") });
  });

  test("keeps the database URL out of a crash report", () => {
    const dir = withTsx();
    fs.writeFileSync(path.join(dir, ".env"), 'DATABASE_URL="postgresql://admin:secret@db:5432/app"\n');
    const result = inspectCatalog("postgresql", {
      baseDir: dir,
      run: () => ({ exitCode: 1, stdout: "", stderr: "Error: connect ECONNREFUSED postgresql://admin:secret@db:5432/app" }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).not.toContain("secret");
      expect(result.error).toContain("[DATABASE_URL]");
    }
    expect(redactCredentials("mysql://root:pw@host/db failed", dir)).toBe("mysql://[redacted]@host/db failed");
  });

  test("needs the project's tsx", () => {
    expect(inspectCatalog("sqlite", { baseDir: tmp() })).toEqual({ ok: false, error: expect.stringContaining("tsx is not installed") });
  });
});

test("only PostgreSQL, MySQL and SQLite catalogs can be read", () => {
  expect(catalogDialect("postgresql")).toBe("postgresql");
  expect(catalogDialect("sqlite")).toBe("sqlite");
  expect(catalogDialect("sqlserver")).toBeUndefined();
  expect(catalogDialect(undefined)).toBeUndefined();
});
