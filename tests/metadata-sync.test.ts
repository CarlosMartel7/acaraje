/**
 * Synchronizing the schema metadata set (lib/parsed-schema.ts's schemaMetadata,
 * lib/parsed-routines.ts and lib/parsed-views.ts): declarations are reconciled with one catalog read and published only
 * when both sources were read. SQL-only changes appear, confirmed removals disappear, a failed read
 * keeps a verified set intact, a failure while publishing restores the previous files, and a panel
 * that never had catalog access shows its declarations as unverified.
 */
import fs from "fs";
import path from "path";

import { normalizeCatalog } from "../src/metadata/catalog";
import { CATALOG_SCRIPT } from "../src/metadata/inspect";
import { PARSED_ROUTINES_FILE, PARSED_SCHEMA_PATH, PARSED_VIEWS_FILE, publishMetadataSet, readMetadataSet } from "../src/metadata/metadata-files";
import { normalizeExpression, normalizeType, reconcileTables } from "../src/metadata/reconcile";
import { unverifiedSet, verifiedSet } from "../src/metadata/snapshot";
import { synchronizeMetadata } from "../src/metadata/sync";
import { NodeRunner } from "../src/shared/project-script";
import { generateSchemaMetadata } from "../src/steps/generate-metadata";
import { sqlParser } from "../src/steps/sql-parser";
import { cleanupStaging, newStagingDir, planOperations, stageGeneratedState, syncStagedMetadata, verifyStaging } from "../src/update/apply";
import { loadUpdateConfig } from "../src/update/config";
import { buildUpdatePlan } from "../src/update/plan";
import { readGeneratedSchema } from "../src/update/generated-state";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { installFakeTsx, sqliteCatalogOutput } from "./helpers/catalog-script";

afterAll(cleanupProjects);

const SCHEMA = `
CREATE TABLE "Customer" (
  "id" INTEGER PRIMARY KEY,
  "email" TEXT NOT NULL,
  "tier" TEXT NOT NULL DEFAULT 'basic'
);
CREATE TABLE "Order" (
  "id" INTEGER PRIMARY KEY,
  "customerId" INTEGER NOT NULL REFERENCES "Customer"("id") ON DELETE CASCADE,
  "total" REAL NOT NULL
);
CREATE INDEX "Order_customer" ON "Order" ("customerId");
`;

// Installed by hand: the schema file doesn't declare it, the catalog lists it.
const VIEW = `
CREATE VIEW "CustomerSpend" AS SELECT c."email", SUM(o."total") AS "spent" FROM "Customer" c
  LEFT JOIN "Order" o ON o."customerId" = c."id" GROUP BY c."email";
`;

const METADATA_FILES = [PARSED_SCHEMA_PATH, PARSED_ROUTINES_FILE, PARSED_VIEWS_FILE];

const runnerFor = (stdout: string): NodeRunner => jest.fn(() => ({ exitCode: 0, stdout, stderr: "" }));
const failingRunner: NodeRunner = () => ({ exitCode: 1, stdout: "", stderr: "Error: SQLITE_CANTOPEN: unable to open database file" });

function sqlProject(): string {
  const dir = generatedProject({ orm: "pure-sql", schema: SCHEMA });
  installFakeTsx(dir);
  return dir;
}

/** Stages an update in `dir`, synchronizes the metadata with `run`, and applies nothing. */
function stageUpdate(dir: string, run: NodeRunner, now = new Date("2026-12-07T16:00:00.000Z")) {
  const config = loadUpdateConfig(dir);
  if (!config.ok) throw new Error(config.message);
  const planned = buildUpdatePlan(config.config, dir);
  if (!planned.ok) throw new Error(planned.message);
  const staging = stageGeneratedState(config.config, planned.plan, newStagingDir(dir), dir);
  const sync = syncStagedMetadata(config.config, planned.plan, staging, { baseDir: dir, run, now });
  const problems = sync.ok ? verifyStaging(staging, planned.plan) : [];
  const operations = planOperations(staging, planned.plan, dir);
  return { sync, staging, problems, operations, run };
}

/** Applies the staged metadata files to the panel, as a successful update does. */
function applyStaged(dir: string, staging: ReturnType<typeof stageUpdate>["staging"]) {
  for (const file of METADATA_FILES) {
    const content = staging.files.get(file.split(path.sep).join("/"))!;
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  cleanupStaging(staging);
}

describe("update-schema synchronization on SQLite", () => {
  const dir = sqlProject();
  let installed: string;
  let withSqlOnlyIndex: string;

  beforeAll(async () => {
    installed = await sqliteCatalogOutput(`${SCHEMA}${VIEW}`);
    withSqlOnlyIndex = await sqliteCatalogOutput(`${SCHEMA}${VIEW}\nCREATE INDEX "Customer_email" ON "Customer" ("email");`);
  });

  test("a panel generated before metadata existed is inspected with the staged script and gets a verified set", () => {
    const { sync, problems, operations, staging, run } = stageUpdate(dir, runnerFor(installed));
    expect(sync).toMatchObject({ ok: true, verified: true });
    expect(problems).toEqual([]);
    // The staged copy of the script ran, from the project folder.
    const [[args, options]] = (run as jest.Mock).mock.calls;
    expect(args[1]).toContain(path.join(".acaraje-update-staging"));
    expect(args[1]).toMatch(/scripts[\\/]acaraje-catalog\.ts$/);
    expect(options.cwd).toBe(dir);
    expect(operations.writes).toEqual(
      expect.arrayContaining(["lib/parsed-schema.ts", "lib/parsed-routines.ts", "lib/parsed-views.ts", "scripts/acaraje-catalog.ts"]),
    );
    applyStaged(dir, staging);

    const set = readMetadataSet(dir);
    expect(set.schemaMetadata?.verification).toEqual({ status: "verified", verifiedAt: "2026-12-07T16:00:00.000Z", dialect: "sqlite" });
    expect(set.routines).toMatchObject({ status: "verified", routines: null });
    // The installed view, keyless like every view, with the details SQLite can't give marked as such.
    expect(set.views).toEqual({
      status: "verified",
      verifiedAt: "2026-12-07T16:00:00.000Z",
      dialect: "sqlite",
      views: [
        {
          id: "/CustomerSpend",
          schema: null,
          name: "CustomerSpend",
          columns: [
            { name: "email", type: "TEXT", nullable: null },
            { name: "spent", type: null, nullable: null },
          ],
          definition: expect.stringContaining('CREATE VIEW "CustomerSpend"'),
          dependsOn: null,
          settings: { options: [], definer: null, security: null, checkOption: null, algorithm: null, triggers: [], keptOnlyInPlace: [] },
        },
      ],
      unavailable: [
        { section: "view-dependencies", kind: "unsupported", reason: expect.any(String) },
        { section: "view-keys", kind: "unsupported", reason: expect.any(String) },
      ],
    });
    // The view is no table: Models doesn't list it.
    expect(set.schemaMetadata!.tables.map((t) => t.name)).toEqual(["Customer", "Order"]);
    const order = set.schemaMetadata!.tables.find((t) => t.name === "Order")!;
    expect(order.status).toBe("match");
    expect(order.foreignKeys[0]).toMatchObject({ status: "match", declared: { onDelete: "CASCADE" }, verified: { onDelete: "CASCADE" } });
    // parsedSchema still reads as update-schema's generated state.
    expect(readGeneratedSchema(dir).ok).toBe(true);
  });

  test("a re-run that finds the same catalog changes nothing", () => {
    const { operations, staging } = stageUpdate(dir, runnerFor(installed), new Date("2026-12-08T09:00:00.000Z"));
    expect(operations.writes.filter((file) => file.startsWith("lib/parsed-"))).toEqual([]);
    cleanupStaging(staging);
  });

  test("a SQL-only index appears after the next successful refresh", () => {
    const { operations, staging } = stageUpdate(dir, runnerFor(withSqlOnlyIndex), new Date("2026-12-08T10:00:00.000Z"));
    expect(operations.writes).toContain("lib/parsed-schema.ts");
    applyStaged(dir, staging);
    const set = readMetadataSet(dir);
    expect(set.schemaMetadata?.verification).toMatchObject({ verifiedAt: "2026-12-08T10:00:00.000Z" });
    const customer = set.schemaMetadata!.tables.find((t) => t.name === "Customer")!;
    expect(customer.indexes).toEqual([
      expect.objectContaining({ status: "verified-only", declared: null, verified: expect.objectContaining({ name: "Customer_email" }) }),
    ]);
  });

  test("a verified removal disappears", () => {
    const { staging } = stageUpdate(dir, runnerFor(installed), new Date("2026-12-08T11:00:00.000Z"));
    applyStaged(dir, staging);
    const customer = readMetadataSet(dir).schemaMetadata!.tables.find((t) => t.name === "Customer")!;
    expect(customer.indexes).toEqual([]);
  });

  test("a failed catalog read keeps the verified set and stages nothing", () => {
    const before = METADATA_FILES.map((file) => fs.readFileSync(path.join(dir, file), "utf-8"));
    const { sync, staging } = stageUpdate(dir, failingRunner);
    expect(sync).toEqual({
      ok: false,
      message: expect.stringMatching(/couldn't be read \([\s\S]*SQLITE_CANTOPEN[\s\S]*last verified at 2026-12-08T11:00:00\.000Z were kept/),
    });
    // update-schema stops here, before planning or applying anything.
    cleanupStaging(staging);
    expect(METADATA_FILES.map((file) => fs.readFileSync(path.join(dir, file), "utf-8"))).toEqual(before);
    expect(readMetadataSet(dir).views).toMatchObject({ status: "verified", views: [expect.objectContaining({ name: "CustomerSpend" })] });
  });
});

test("a panel that never read its catalog keeps unverified declarations when the read fails", () => {
  const dir = sqlProject();
  const { sync, problems, staging } = stageUpdate(dir, failingRunner);
  expect(sync).toMatchObject({ ok: true, verified: false, warning: expect.stringContaining("couldn't be read") });
  expect(problems).toEqual([]);
  applyStaged(dir, staging);
  const set = readMetadataSet(dir);
  expect(set.schemaMetadata?.verification).toMatchObject({ status: "unverified" });
  expect(set.routines).toMatchObject({ status: "unavailable" });
  expect(set.views).toMatchObject({ status: "unavailable", reason: expect.stringContaining("couldn't be read") });
  for (const table of set.schemaMetadata!.tables) expect(table.status).toBe("unverified");
});

test("first generation records declarations as unverified, and routines and views as unavailable", () => {
  const dir = generatedProject({ orm: "pure-sql", schema: SCHEMA });
  const schema = sqlParser(path.join(dir, "database", "schema.sql"), "Sqlite");
  generateSchemaMetadata(schema, "pure-sql", dir);
  expect(fs.existsSync(path.join(dir, CATALOG_SCRIPT))).toBe(true);
  const set = readMetadataSet(dir);
  expect(set.schemaMetadata).toMatchObject({ verification: { status: "unverified", reason: "The database catalog hasn't been read yet." } });
  expect(set.schemaMetadata!.tables.map((t) => [t.name, t.status])).toEqual([
    ["Customer", "unverified"],
    ["Order", "unverified"],
  ]);
  expect(set.routines).toEqual({ status: "unavailable", reason: "The database catalog hasn't been read yet." });
  expect(set.views).toEqual({ status: "unavailable", reason: "The database catalog hasn't been read yet." });
});

test("a database that can't list its views still verifies its tables, with the views marked unreadable", () => {
  const schema = sqlParser(path.join(__dirname, "sampleDBs", "schema.sqlite.sql"), "Sqlite");
  const context = { orm: "pure-sql" as const, schema, fullSchema: schema };
  const catalog = normalizeCatalog("sqlite", {
    objects: { rows: [] },
    columns: { rows: [] },
    foreignKeys: { rows: [] },
    indexes: { rows: [] },
    views: { rows: [] },
    viewColumns: { error: "no such table: main.Gone" },
  });
  if (!catalog.ok) throw new Error(catalog.error);
  const set = verifiedSet(context, catalog.catalog, { now: new Date("2026-12-09T10:00:00.000Z") });
  expect(set.schemaMetadata.verification).toMatchObject({ status: "verified" });
  expect(set.views).toMatchObject({
    status: "verified",
    views: null,
    unavailable: expect.arrayContaining([{ section: "views", kind: "inaccessible", reason: "no such table: main.Gone" }]),
  });
  // Routine sections stay with routines, view sections with views.
  expect(set.routines.status === "verified" && set.routines.unavailable.map((entry) => entry.section)).toEqual(["routines"]);
});

describe("publishing the set", () => {
  const schema = sqlParser(path.join(__dirname, "sampleDBs", "schema.sqlite.sql"), "Sqlite");
  const context = { orm: "pure-sql" as const, schema, fullSchema: schema };

  test("a failure while moving a later file puts the earlier ones back", () => {
    const dir = generatedProject({ orm: "pure-sql" });
    publishMetadataSet(schema, unverifiedSet(context), dir);
    const before = METADATA_FILES.map((file) => fs.readFileSync(path.join(dir, file), "utf-8"));

    const catalog = { dialect: "sqlite" as const, tables: [], routines: null, views: [], unavailable: [] };
    let renames = 0;
    const result = publishMetadataSet(schema, verifiedSet(context, catalog), dir, (from, to) => {
      if (++renames === 3) throw new Error("EACCES");
      fs.renameSync(from, to);
    });

    expect(result).toEqual({ ok: false, message: expect.stringContaining("EACCES") });
    expect(METADATA_FILES.map((file) => fs.readFileSync(path.join(dir, file), "utf-8"))).toEqual(before);
    expect(fs.readdirSync(path.join(dir, "lib")).filter((file) => file.endsWith(".acaraje-tmp"))).toEqual([]);
  });
});

describe("synchronizeMetadata", () => {
  const schema = sqlParser(path.join(__dirname, "sampleDBs", "schema.sqlite.sql"), "Sqlite");
  const context = { orm: "pure-sql" as const, schema, fullSchema: schema };

  test("a database whose catalog can't be read is never verified", () => {
    const other = { ...schema, datasource: { provider: "sqlserver", url: "" } };
    const inspect = jest.fn();
    const result = synchronizeMetadata({ ...context, schema: other }, { inspect, previous: {} });
    expect(inspect).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, verified: false, warning: expect.stringContaining("sqlserver") });
  });

  test("tables the panel leaves out aren't listed as database-only", () => {
    const catalog = normalizeCatalog("sqlite", {
      objects: { rows: [] },
      columns: {
        rows: [
          { table_name: "acaraje_import_batches", position: 0, column_name: "id", data_type: "TEXT", not_null: 1, default_value: null, pk: 1, hidden: 0 },
          { table_name: "audit", position: 0, column_name: "id", data_type: "INTEGER", not_null: 1, default_value: null, pk: 1, hidden: 0 },
        ],
      },
      foreignKeys: { rows: [] },
      indexes: { rows: [] },
    });
    if (!catalog.ok) throw new Error(catalog.error);
    const set = verifiedSet(context, catalog.catalog);
    const extra = set.schemaMetadata.tables.filter((t) => t.model === null).map((t) => [t.name, t.status]);
    expect(extra).toEqual([["audit", "verified-only"]]);
  });
});

describe("reconciling declarations with the catalog", () => {
  const table = (overrides: Partial<SchemaMetadata.Table>): SchemaMetadata.Table => ({
    schema: null,
    name: "orders",
    columns: [],
    primaryKey: null,
    uniques: [],
    checks: [],
    indexes: [],
    foreignKeys: [],
    unparsed: [],
    ...overrides,
  });
  const column = (name: string, overrides: Partial<SchemaMetadata.Column> = {}): SchemaMetadata.Column => ({
    name,
    field: null,
    type: "integer",
    nullable: false,
    default: null,
    generated: null,
    autoIncrement: false,
    ...overrides,
  });
  const fk = (onDelete: SchemaMetadata.ReferentialAction | null): SchemaMetadata.ForeignKey => ({
    name: null,
    columns: ["tenant_id", "customer_id"],
    references: { schema: null, table: "customers", columns: ["tenant_id", "id"] },
    onDelete,
    onUpdate: null,
  });
  const catalog = (tables: SchemaMetadata.Table[]): SchemaMetadata.Catalog => ({ dialect: "postgresql", tables, routines: [], views: [], unavailable: [] });

  test("shows both values of a confirmed difference and keeps composite keys grouped", () => {
    const [orders] = reconcileTables(
      [{ model: "Order", table: table({ foreignKeys: [fk("CASCADE")] }) }],
      catalog([table({ schema: "public", foreignKeys: [{ ...fk("RESTRICT"), name: "orders_customer_fkey" }] })]),
      { sqlDeclarations: true, dialect: "postgresql" },
    );
    expect(orders.status).toBe("differs");
    expect(orders.foreignKeys).toEqual([
      expect.objectContaining({ status: "differs", differences: ["onDelete"], declared: fk("CASCADE"), verified: expect.objectContaining({ onDelete: "RESTRICT" }) }),
    ]);
  });

  test("an action the schema doesn't state isn't a difference", () => {
    const [orders] = reconcileTables([{ model: "Order", table: table({ foreignKeys: [fk(null)] }) }], catalog([table({ foreignKeys: [fk("NO ACTION")] })]), {
      sqlDeclarations: false,
      dialect: "postgresql",
    });
    expect(orders.foreignKeys[0].status).toBe("match");
  });

  test("labels objects found in one source without pairing them", () => {
    const [orders] = reconcileTables(
      [{ model: "Order", table: table({ checks: [{ name: null, column: null, expression: "total > 0" }] }) }],
      catalog([table({ checks: [{ name: "orders_total_check", column: null, expression: "total >= (0)::numeric" }] })]),
      { sqlDeclarations: true, dialect: "postgresql" },
    );
    expect(orders.checks.map((c) => c.status)).toEqual(["declared-only", "verified-only"]);
  });

  test("compares SQL types and defaults in one spelling, and never Prisma types with database ones", () => {
    const declared = table({ columns: [column("id", { type: "SERIAL", autoIncrement: true }), column("name", { type: "VARCHAR(40)", default: "'x'" })] });
    const verified = table({
      columns: [
        column("id", { type: "integer", default: "nextval('orders_id_seq'::regclass)", autoIncrement: true }),
        column("name", { type: "character varying(40)", default: "'x'::character varying" }),
      ],
    });
    const [sql] = reconcileTables([{ model: "Order", table: declared }], catalog([verified]), { sqlDeclarations: true, dialect: "postgresql" });
    expect(sql.columns.map((c) => c.status)).toEqual(["match", "match"]);

    const prisma = table({ columns: [column("name", { type: "String", default: "uuid()" })] });
    const [fromPrisma] = reconcileTables([{ model: "Order", table: prisma }], catalog([table({ columns: [column("name", { type: "text" })] })]), {
      sqlDeclarations: false,
      dialect: "postgresql",
    });
    expect(fromPrisma.columns[0].status).toBe("match");
  });

  test("never matches a table whose schema is ambiguous", () => {
    const tables = reconcileTables([{ model: "Order", table: table({}) }], catalog([table({ schema: "a" }), table({ schema: "b" })]), {
      sqlDeclarations: true,
      dialect: "postgresql",
    });
    expect(tables.map((t) => [t.model, t.status])).toEqual([
      ["Order", "declared-only"],
      [null, "verified-only"],
      [null, "verified-only"],
    ]);
  });

  test("normalizes harmless expression spelling and SQL types", () => {
    const pgColumns = new Map([["total", "numeric(5, 2)"], ["status", "text"]]);
    const sql = (value: string) => normalizeExpression(value, "postgresql", null, pgColumns);
    expect(sql("CHECK_ME((total >= (0)::numeric))")).toBe(sql("check_me((TOTAL>=0))"));
    expect(sql(`("Price" >= 0)`)).toBe(sql(`"Price">=0`));
    expect(sql("STATUS IN ('a')")).toBe(sql("status in ('a')"));
    expect(sql("status = 'Open'")).toBe(sql("status = ('Open'::text)"));
    const mysqlColumns = new Map([["price", "integer"], ["qty", "integer"]]);
    expect(normalizeExpression("price*qty", "mysql", null, mysqlColumns))
      .toBe(normalizeExpression("`price` * `qty`", "mysql", null, mysqlColumns));
    expect(normalizeType("INT", "postgresql")).toBe("integer");
    expect(normalizeType("int(11)", "mysql")).toBe("integer");
    expect(normalizeType("TIMESTAMP", "postgresql")).toBe("timestamp without time zone");
    expect(normalizeType("DECIMAL(10, 2)", "postgresql")).toBe("numeric(10,2)");
  });

  test.each([
    ["status IN ('Open')", "status IN ('open')"],
    ["'New York'", "'NewYork'"],
    ['"Price" > 0', '"price" > 0'],
    ["total >= (1)::numeric(2, 0)", "total >= 1"],
    ["total >= 1::numeric", "total >= 1"],
    ["(left_val + right_val) * 2", "left_val + right_val * 2"],
    ["combine((a, b))", "combine(a, b)"],
    ["ab", "a b"],
  ])("keeps distinct PostgreSQL expressions distinct (%s and %s)", (declared, installed) => {
    expect(normalizeExpression(declared, "postgresql")).not.toBe(normalizeExpression(installed, "postgresql"));
  });
});

test("an index-only change to the schema is a schema change", () => {
  const { diffSchemas } = require("../src/update/schema-diff") as typeof import("../src/update/schema-diff");
  const dir = generatedProject({ orm: "pure-sql", schema: SCHEMA });
  const file = path.join(dir, "database", "schema.sql");
  const before = sqlParser(file, "Sqlite");
  fs.writeFileSync(file, `${SCHEMA}\nCREATE INDEX "Customer_email" ON "Customer" ("email");`);
  const after = sqlParser(file, "Sqlite");
  expect(diffSchemas(before, after).changes).toEqual([
    expect.objectContaining({ kind: "field-changed", model: "Customer", message: "Model Customer's keys, constraints or indexes changed." }),
  ]);
});
