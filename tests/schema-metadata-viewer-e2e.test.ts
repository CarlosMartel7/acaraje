/**
 * The Schema Metadata Viewer in generated panels, end to end: `acaraje update-schema` reads each
 * database's catalog through the panel's own scripts/acaraje-catalog.ts, publishes
 * lib/parsed-schema.ts's schemaMetadata and lib/parsed-routines.ts together, and the generated
 * endpoints serve them. Covers PostgreSQL + Prisma + REST, MySQL + Kysely + tRPC and SQLite +
 * Kysely + REST (a real catalog read on node:sqlite): composite keys, routine details, provenance,
 * SQL-only changes, verified removals, failure preservation, dialect gaps, and that browsing is
 * read-only, behind the login, and never reads the catalog itself.
 */
import fs from "fs";
import path from "path";

import { PARSED_ROUTINES_FILE, PARSED_SCHEMA_PATH, readMetadataSet } from "../src/metadata/metadata-files";
import { createFolderStructure } from "../src/steps/generate-folders";
import { generateComponents } from "../src/steps/generate-components";
import { generateFrontEnd } from "../src/steps/generate-front-end";
import { generateQuery } from "../src/steps/generate-query";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { generateSchemaMetadata } from "../src/steps/generate-metadata";
import { readGeneratedSchema } from "../src/update/generated-state";
import { catalogScriptOutput, installFakeTsx, sqliteCatalogOutput } from "./helpers/catalog-script";
import { cleanupProjects, generatedProject, writeSchema } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";
import { runCommand } from "./helpers/run-command";

// update-schema reloads its modules, so the child_process mock forwards to a module-level
// function. The catalog script answers with `catalogReply`; every other project command
// (`prisma migrate diff`, `prisma generate`) succeeds.
// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execSync: jest.fn(),
  // Modules loaded before the mock is set (dprint's libc check) get the real spawnSync.
  spawnSync: (...args: unknown[]) => (mockSpawnSync ?? jest.requireActual("child_process").spawnSync)(...args),
}));
let catalogReply: { stdout: string } | { fail: string } = { fail: "not set" };
mockSpawnSync = jest.fn((_file: string, args: string[]) => {
  if (String(args?.[1] ?? "").endsWith(path.join("scripts", "acaraje-catalog.ts"))) {
    return "fail" in catalogReply
      ? { status: 1, stdout: "", stderr: catalogReply.fail }
      : { status: 0, stdout: catalogReply.stdout, stderr: "" };
  }
  return { status: 0, stdout: "", stderr: "" };
});
const catalogRuns = () => mockSpawnSync!.mock.calls.filter(([, args]) => String(args?.[1] ?? "").includes("acaraje-catalog")).length;

jest.setTimeout(60000);
afterAll(cleanupProjects);

type Orm = "prisma" | "pure-sql";

/** A generated panel as init leaves it: CRUD output plus the Schemas, Relations and routines endpoints and the metadata files. */
function panel(options: { orm: Orm; schema: string; api: "rest" | "trpc"; provider?: "sqlite" | "postgresql" | "mysql" }): string {
  const dir = generatedProject(options);
  generateRestOfApi(options.api, dir);
  const generated = readGeneratedSchema(dir);
  if (!generated.ok) throw new Error(generated.message);
  generateSchemaMetadata(generated.schema, options.orm, dir);
  installFakeTsx(dir);
  return dir;
}

const metadataFiles = (dir: string) => [PARSED_SCHEMA_PATH, PARSED_ROUTINES_FILE].map((file) => fs.readFileSync(path.join(dir, file), "utf-8"));
const tableOf = (dir: string, name: string) => readMetadataSet(dir).schemaMetadata!.tables.find((table) => table.name === name)!;
const relationsData = (dir: string): Relations.RelationsData => loadGeneratedModule(dir, "lib/schema-metadata.ts").relationsData();
const routines = (dir: string) => loadGeneratedModule(dir, "lib/routines.ts");

async function update(dir: string, reply: typeof catalogReply, confirms: boolean[] = []) {
  catalogReply = reply;
  // A reviewed dry run, which every successful update archives.
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  return runCommand("update-schema", dir, { confirms });
}

// --- PostgreSQL + Prisma + REST -----------------------------------------------------------------

const PRISMA = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Customer {
  tenantId Int
  id       Int
  name     String
  orders   Order[]

  @@id([tenantId, id])
}

model Order {
  id         Int      @id @default(autoincrement())
  tenantId   Int      @map("tenant_id")
  customerId Int      @map("customer_id")
  total      Decimal
  customer   Customer @relation(fields: [tenantId, customerId], references: [tenantId, id], onDelete: Cascade)

  @@index([tenantId, customerId])
  @@map("orders")
}
`;

const pgColumn = (table: string, name: string, type: string, extra: Record<string, unknown> = {}) => ({
  schema_name: "public",
  table_name: table,
  column_name: name,
  data_type: type,
  nullable: false,
  default_value: null,
  generated: null,
  is_identity: false,
  ...extra,
});
const pgConstraint = (table: string, name: string, kind: string, columns: string[], extra: Record<string, unknown> = {}) => ({
  schema_name: "public",
  table_name: table,
  constraint_name: name,
  kind,
  columns,
  definition: "",
  ref_schema: null,
  ref_table: null,
  ref_columns: null,
  on_delete: null,
  on_update: null,
  ...extra,
});
const pgIndex = (table: string, name: string, columns: string[], extra: Record<string, unknown> = {}) => ({
  schema_name: "public",
  table_name: table,
  index_name: name,
  is_unique: false,
  elements: columns.map((column) => ({ text: column, attnum: 1 })),
  predicate: null,
  method: "btree",
  ...extra,
});
const pgRoutine = (name: string, kind: string, args: [string, string][], extra: Record<string, unknown> = {}) => ({
  schema_name: "public",
  routine_name: name,
  kind,
  identity_arguments: args.map(([, type]) => type).join(", "),
  argument_names: args.map(([argument]) => argument),
  argument_modes: args.map(() => "i"),
  argument_types: args.map(([, type]) => type),
  returns: kind === "p" ? null : "numeric",
  language: "plpgsql",
  definition: `CREATE OR REPLACE FUNCTION public.${name}(...) -- ${args.length} arguments`,
  ...extra,
});

function postgresCatalog({ withSqlOnlyIndex }: { withSqlOnlyIndex: boolean }) {
  return catalogScriptOutput("postgresql", {
    searchPath: { rows: [{ schemas: JSON.stringify(["public"]) }] },
    columns: {
      rows: [
        pgColumn("Customer", "tenantId", "integer"),
        pgColumn("Customer", "id", "integer"),
        pgColumn("Customer", "name", "text"),
        pgColumn("orders", "id", "integer", { default_value: "nextval('orders_id_seq'::regclass)" }),
        pgColumn("orders", "tenant_id", "integer"),
        pgColumn("orders", "customer_id", "integer"),
        pgColumn("orders", "total", "numeric(65,30)"),
      ],
    },
    constraints: {
      rows: [
        pgConstraint("Customer", "Customer_pkey", "p", ["tenantId", "id"]),
        pgConstraint("orders", "orders_pkey", "p", ["id"]),
        pgConstraint("orders", "orders_tenant_id_customer_id_fkey", "f", ["tenant_id", "customer_id"], {
          ref_schema: "public",
          ref_table: "Customer",
          ref_columns: ["tenantId", "id"],
          on_delete: "c",
          on_update: "c",
        }),
      ],
    },
    indexes: {
      rows: [
        pgIndex("orders", "orders_tenant_id_customer_id_idx", ["tenant_id", "customer_id"]),
        ...(withSqlOnlyIndex ? [pgIndex("orders", "orders_total_idx", ["total"], { elements: [{ text: "total", attnum: 4, desc: true }] })] : []),
      ],
    },
    routines: {
      rows: [
        pgRoutine("order_total", "f", [["order_id", "integer"]]),
        pgRoutine("order_total", "f", [["order_id", "integer"], ["with_tax", "boolean"]]),
        pgRoutine("close_month", "p", []),
      ],
    },
  });
}

describe("PostgreSQL + Prisma + REST", () => {
  const dir = panel({ orm: "prisma", schema: PRISMA, api: "rest" });

  test("first generation without catalog access shows unverified declarations and unavailable routines", () => {
    expect(readMetadataSet(dir).schemaMetadata?.verification).toMatchObject({ status: "unverified" });
    expect(routines(dir).routineList()).toEqual({ status: "unavailable", reason: "The database catalog hasn't been read yet." });
    expect(relationsData(dir).relations[0].foreignKey?.status).toBe("unverified");
  });

  test("update-schema verifies composite keys and lists overloads, with a SQL-only index", async () => {
    const run = await update(dir, { stdout: postgresCatalog({ withSqlOnlyIndex: true }) });
    expect(run.exitCodes).toEqual([]);

    const customer = tableOf(dir, "Customer");
    expect(customer.primaryKey).toMatchObject({ status: "match", verified: { columns: ["tenantId", "id"] } });
    const orders = tableOf(dir, "orders");
    // Prisma's @@index names its index implicitly, so the name comes from the catalog.
    expect(orders.indexes.map((index) => [index.status, (index.verified ?? index.declared)!.name])).toEqual([
      ["match", "orders_tenant_id_customer_id_idx"],
      ["verified-only", "orders_total_idx"],
    ]);
    // Prisma types and Prisma-side defaults are never compared with database ones.
    expect(orders.columns.every((column) => column.status === "match")).toBe(true);

    const relation = relationsData(dir).relations.find((r) => r.from === "Order")!;
    expect(relation.columnPairs).toEqual([
      { from: "tenant_id", to: "tenantId" },
      { from: "customer_id", to: "id" },
    ]);
    // onUpdate isn't declared, so CASCADE in the database isn't a difference.
    expect(relation.foreignKey).toMatchObject({ status: "match", declared: { onDelete: "CASCADE", onUpdate: null }, verified: { onUpdate: "CASCADE" } });

    const list = routines(dir).routineList();
    expect(list.routines.map((r: Routines.Summary) => r.signature)).toEqual(["order_total(integer)", "order_total(integer, boolean)", "close_month()"]);
    expect(JSON.stringify(list)).not.toContain("CREATE OR REPLACE");
    const detail = routines(dir).routineDetail(list.routines[1].id);
    expect(detail.routine).toMatchObject({ parameters: [{ name: "order_id" }, { name: "with_tax", type: "boolean" }], language: "plpgsql" });
    expect(detail.routine.definition).toContain("2 arguments");
  });

  test("a SQL-only index dropped from the database disappears on the next refresh", async () => {
    const before = readMetadataSet(dir).schemaMetadata!.verification;
    const run = await update(dir, { stdout: postgresCatalog({ withSqlOnlyIndex: false }) });
    expect(run.exitCodes).toEqual([]);
    expect(tableOf(dir, "orders").indexes.map((index) => (index.verified ?? index.declared)!.name)).toEqual(["orders_tenant_id_customer_id_idx"]);
    expect(readMetadataSet(dir).schemaMetadata!.verification).not.toEqual(before);
  });

  test("a failed catalog read changes neither metadata file", async () => {
    const before = metadataFiles(dir);
    const run = await update(dir, { fail: "Error: connect ECONNREFUSED 127.0.0.1:5432" });
    expect(run.exitCodes).toEqual([1]);
    expect(run.output.join("\n")).toMatch(/couldn't be read[\s\S]*ECONNREFUSED[\s\S]*were kept as they are/);
    expect(metadataFiles(dir)).toEqual(before);
  });

  test("a schema change while the catalog is unreachable is refused, so declarations never outrun the catalog", async () => {
    const before = metadataFiles(dir);
    writeSchema(dir, "prisma", PRISMA.replace("  name     String\n", "  name     String\n  email    String?\n"));
    const run = await update(dir, { fail: "Error: connect ECONNREFUSED 127.0.0.1:5432" });
    expect(run.exitCodes).toEqual([1]);
    expect(metadataFiles(dir)).toEqual(before);
    expect(fs.readFileSync(path.join(dir, PARSED_SCHEMA_PATH), "utf-8")).not.toContain("email");
  });
});

// --- MySQL + Kysely + tRPC ----------------------------------------------------------------------

const MYSQL = `CREATE TABLE products (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  price INT NOT NULL,
  quantity INT NOT NULL,
  total INT AS (price * quantity) STORED,
  CONSTRAINT price_positive CHECK (price > 0)
);
`;

function mysqlCatalog({ withNameIndex }: { withNameIndex: boolean }) {
  const column = (name: string, type: string, extra: Record<string, unknown> = {}) => ({
    schema_name: "shop",
    table_name: "products",
    column_name: name,
    data_type: type,
    is_nullable: "NO",
    default_value: null,
    generated: null,
    extra: "",
    ...extra,
  });
  return catalogScriptOutput("mysql", {
    columns: {
      rows: [
        column("id", "int", { extra: "auto_increment" }),
        column("name", "varchar(80)"),
        column("price", "int"),
        column("quantity", "int"),
        column("total", "int", { generated: "(`price` * `quantity`)", is_nullable: "YES", extra: "STORED GENERATED" }),
      ],
    },
    keys: { rows: [{ schema_name: "shop", table_name: "products", constraint_name: "PRIMARY", kind: "PRIMARY KEY", position: 1, column_name: "id" }] },
    indexes: {
      rows: withNameIndex
        ? [{ schema_name: "shop", table_name: "products", index_name: "products_name", non_unique: 1, position: 1, column_name: "name", collation: "A", method: "BTREE" }]
        : [],
    },
    // MySQL 5.7: no CHECK_CONSTRAINTS view.
    checks: { error: "Table 'information_schema.CHECK_CONSTRAINTS' doesn't exist" },
    routines: { rows: [{ schema_name: "shop", routine_name: "restock", specific_name: "restock", kind: "PROCEDURE", returns: null, language: "SQL", definition: null }] },
    parameters: { rows: [{ specific_name: "restock", kind: "PROCEDURE", position: 1, parameter_name: "amount", data_type: "int", mode: "IN" }] },
  });
}

describe("MySQL + Kysely + tRPC", () => {
  const dir = panel({ orm: "pure-sql", schema: MYSQL, api: "trpc", provider: "mysql" });

  test("dialect gaps stay unverified instead of looking like removals", async () => {
    const run = await update(dir, { stdout: mysqlCatalog({ withNameIndex: false }) });
    expect(run.exitCodes).toEqual([]);

    const products = tableOf(dir, "products");
    expect(products.checks).toEqual([expect.objectContaining({ status: "unverified", declared: expect.objectContaining({ name: "price_positive" }) })]);
    expect(readMetadataSet(dir).schemaMetadata!.unavailable.filter((entry) => !entry.section.startsWith("view"))).toEqual([
      expect.objectContaining({ section: "checks", kind: "unsupported" }),
      expect.objectContaining({ section: "routine-definitions", kind: "inaccessible" }),
    ]);
    // SQL declarations are compared in one spelling: INT AS (...) STORED and the catalog's backticks match.
    expect(products.columns.find((c) => c.declared?.name === "total")).toMatchObject({ status: "match" });

    const [restock] = routines(dir).routineList().routines;
    expect(restock).toMatchObject({ kind: "procedure", signature: "restock(int)", hasDefinition: false });
    expect(routines(dir).routineDetail(restock.id).definitionUnavailable).toMatchObject({ section: "routine-definitions", kind: "inaccessible" });
  });

  test("an index added to the schema and the database is verified once the migration is confirmed", async () => {
    writeSchema(dir, "pure-sql", `${MYSQL}CREATE INDEX products_name ON products (name);\n`);
    const runsBefore = catalogRuns();
    const run = await update(dir, { stdout: mysqlCatalog({ withNameIndex: true }) }, [true]);
    expect(run.exitCodes).toEqual([]);
    // Read once with the staged update, and again after the migration changed the database.
    expect(catalogRuns() - runsBefore).toBe(2);
    expect(tableOf(dir, "products").indexes).toEqual([expect.objectContaining({ status: "match", declared: expect.objectContaining({ name: "products_name" }) })]);
  });
});

// --- SQLite + Kysely + REST, with a real catalog read --------------------------------------------

const SQLITE = `CREATE TABLE "Author" (
  "id" INTEGER PRIMARY KEY,
  "email" TEXT NOT NULL,
  "handle" TEXT NOT NULL,
  UNIQUE ("email", "handle")
);
CREATE TABLE "Post" (
  "id" INTEGER PRIMARY KEY,
  "authorId" INTEGER NOT NULL REFERENCES "Author"("id") ON DELETE CASCADE,
  "title" TEXT NOT NULL CHECK (length("title") > 0)
);
`;

describe("SQLite + Kysely + REST", () => {
  const dir = panel({ orm: "pure-sql", schema: SQLITE, api: "rest" });

  test("verifies composite uniques, checks and actions from the installed database, and reports no routines", async () => {
    const run = await update(dir, { stdout: await sqliteCatalogOutput(SQLITE) });
    expect(run.exitCodes).toEqual([]);

    const author = tableOf(dir, "Author");
    expect(author.uniques).toEqual([expect.objectContaining({ status: "match", verified: expect.objectContaining({ columns: ["email", "handle"] }) })]);
    const post = tableOf(dir, "Post");
    expect(post.checks).toEqual([expect.objectContaining({ status: "match" })]);
    expect(relationsData(dir).relations[0].foreignKey).toMatchObject({ status: "match", verified: { onDelete: "CASCADE" } });
    expect(routines(dir).routineList()).toMatchObject({ status: "verified", routines: null, unavailable: [{ section: "routines", kind: "unsupported" }] });
  });

  test("a CHECK the schema declares but the database lacks is a confirmed difference, shown as schema only", async () => {
    const installed = SQLITE.replace(` CHECK (length("title") > 0)`, "");
    const run = await update(dir, { stdout: await sqliteCatalogOutput(installed) });
    expect(run.exitCodes).toEqual([]);
    expect(tableOf(dir, "Post").checks).toEqual([expect.objectContaining({ status: "declared-only" })]);
    expect(tableOf(dir, "Post").status).toBe("differs");
  });

  test("reports literal differences in an installed CHECK, default, generated column and index", async () => {
    const declared = `
CREATE TABLE Ticket (
  id INTEGER PRIMARY KEY,
  status TEXT DEFAULT 'Open',
  city TEXT,
  location TEXT GENERATED ALWAYS AS (city || ' New York') VIRTUAL,
  CONSTRAINT valid_status CHECK (status IN ('Open', 'Closed'))
);
CREATE INDEX Ticket_open ON Ticket ((city || ' New York')) WHERE status = 'Open';
`;
    const issueDir = panel({ orm: "pure-sql", schema: declared, api: "rest" });
    const installed = declared.replace(/'Open'/g, "'open'").replace(/' New York'/g, "' NewYork'");
    const run = await update(issueDir, { stdout: await sqliteCatalogOutput(installed) });
    expect(run.exitCodes).toEqual([]);
    const ticket = tableOf(issueDir, "Ticket");
    expect(ticket.checks[0]).toMatchObject({ status: "differs", differences: ["expression"] });
    expect(ticket.columns.find((column) => column.declared?.name === "status")).toMatchObject({ status: "differs", differences: ["default"] });
    expect(ticket.columns.find((column) => column.declared?.name === "location")).toMatchObject({ status: "differs", differences: ["generated"] });
    expect(ticket.indexes[0]).toMatchObject({ status: "differs", differences: ["columns", "predicate"] });
  });
});

// --- Read-only, protected browsing that never reads the catalog ---------------------------------

describe("runtime browsing", () => {
  for (const api of ["rest", "trpc"] as const) {
    const dir = panel({ orm: "pure-sql", schema: SQLITE, api });
    const generated = readGeneratedSchema(dir);
    if (!generated.ok) throw new Error(generated.message);
    // The rest of what init generates: pages, components, hooks.
    createFolderStructure("Acaraje", generated.schema, api, dir);
    generateQuery(api, dir);
    generateComponents("Acaraje", api, dir);
    generateFrontEnd("Acaraje", dir);

    const runtimeFiles: string[] = [];
    const walk = (folder: string) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) {
          if (!["node_modules", "scripts", "prisma", "database"].includes(entry.name)) walk(file);
        } else if (/\.tsx?$/.test(entry.name)) runtimeFiles.push(file);
      }
    };
    walk(dir);

    // Audit Logs is the one runtime catalog reader, by design: whether the AuditLogs table exists
    // and has the contract's columns, and which tables have capture triggers, change outside any
    // update-schema run, so lib/audit checks them live (README, Audit Logs).
    const AUDIT_RUNTIME_CHECKS = ["lib/audit/context.ts", "lib/audit/queries.ts"];
    // Database Views explain a failed read from the catalog, only in a panel started with next dev
    // (tests/view-pages.test.ts shows a deployed panel never does).
    const VIEW_FAILURE_DIAGNOSIS = ["lib/views/read.ts"];
    // A confirmed Bulk Update checks, on MySQL only, that its one table can roll back (InnoDB), and
    // identifies its table (its schema, on PostgreSQL) to name the triggers that rewrote a value.
    // lib/crud/bulk-records.ts holds that identity query's text, which both adapters run.
    const BULK_UPDATE_ENGINE_CHECK = ["lib/crud/kysely-bulk-update.ts", "lib/crud/prisma-bulk-update.ts", "lib/crud/bulk-records.ts"];

    test(`no page or endpoint reads the catalog, other than Audit Logs' setup checks, local view diagnosis and Bulk Update's engine check (${api})`, () => {
      expect(runtimeFiles.length).toBeGreaterThan(20);
      const readers = runtimeFiles.filter((file) => /information_schema|pg_catalog|sqlite_master|pragma_|acaraje-catalog/i.test(fs.readFileSync(file, "utf-8")));
      const allowed = [...AUDIT_RUNTIME_CHECKS, ...VIEW_FAILURE_DIAGNOSIS, ...BULK_UPDATE_ENGINE_CHECK];
      expect(readers.map((file) => path.relative(dir, file)).filter((file) => !allowed.includes(file))).toEqual([]);
    });

    test(`the metadata endpoints are read-only and need a session (${api})`, () => {
      if (api === "rest") {
        for (const route of ["app/api/schemas/route.ts", "app/api/relations/route.ts", "app/api/routines/route.ts", "app/api/routines/[id]/route.ts"]) {
          const text = fs.readFileSync(path.join(dir, route), "utf-8");
          expect({ route, handlers: text.match(/export async function (\w+)/g) }).toEqual({ route, handlers: ["export async function GET"] });
        }
        // proxy.ts answers 401 for every /api/* route but auth's own.
        const proxy = require("../templates/config/proxy").default("Acaraje").toString() as string;
        expect(proxy).toContain('pathname.startsWith("/api/") && !isAuthApi(pathname)');
      } else {
        for (const router of ["schemas", "relations", "routines"]) {
          const text = fs.readFileSync(path.join(dir, "server", "trpc", "routers", `${router}.ts`), "utf-8");
          expect({ router, mutation: text.includes(".mutation("), publicProcedure: text.includes("publicProcedure") }).toEqual({ router, mutation: false, publicProcedure: false });
          expect(text).toContain("protectedProcedure.");
        }
      }
    });
  }
});
