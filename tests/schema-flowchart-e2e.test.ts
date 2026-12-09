/**
 * The Models diagram in generated panels, end to end: `acaraje update-schema` publishes the
 * verified metadata through the panel's own catalog script, the generated Schemas and Relations
 * endpoints serve it, and lib/schema-diagram.ts and lib/schema-diagram-layout.ts turn those
 * responses into the cards, edges and positions the diagram draws. Follows the Schema Metadata
 * Viewer's matrix: PostgreSQL + Prisma + REST, MySQL + Kysely + tRPC, and SQLite + Kysely + REST
 * with a real catalog read (node:sqlite) of a larger schema. Each schema has an isolated table, a
 * self-relation and a composite foreign key; browsing and laying out the diagram never reads the
 * catalog, runs a project command or writes a file.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";

import { generateComponents } from "../src/steps/generate-components";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { generateSchemaMetadata } from "../src/steps/generate-metadata";
import { readGeneratedSchema } from "../src/update/generated-state";
import { catalogScriptOutput, installFakeTsx, sqliteCatalogOutput } from "./helpers/catalog-script";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule, trpcRouterStub } from "./helpers/generated-module";
import { runCommand } from "./helpers/run-command";

// update-schema reloads its modules, so the child_process mock forwards to a module-level
// function. The catalog script answers with `catalogReply`; every other project command succeeds.
// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execSync: jest.fn(),
  spawnSync: (...args: unknown[]) => (mockSpawnSync ?? jest.requireActual("child_process").spawnSync)(...args),
}));
let catalogReply: { stdout: string } = { stdout: "" };
mockSpawnSync = jest.fn((_file: string, args: string[]) => {
  if (String(args?.[1] ?? "").endsWith(path.join("scripts", "acaraje-catalog.ts"))) return { status: 0, stdout: catalogReply.stdout, stderr: "" };
  return { status: 0, stdout: "", stderr: "" };
});

jest.setTimeout(60000);
afterAll(cleanupProjects);

type Api = "rest" | "trpc";

/** A panel as init leaves it, verified against the catalog by one update-schema run. */
async function verifiedPanel(options: { orm: "prisma" | "pure-sql"; schema: string; api: Api; provider?: "sqlite" | "postgresql" | "mysql" }, catalog: string): Promise<string> {
  const dir = generatedProject(options);
  generateRestOfApi(options.api, dir);
  generateComponents("Acaraje", options.api, dir);
  const generated = readGeneratedSchema(dir);
  if (!generated.ok) throw new Error(generated.message);
  generateSchemaMetadata(generated.schema, options.orm, dir);
  installFakeTsx(dir);

  catalogReply = { stdout: catalog };
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  const run = await runCommand("update-schema", dir);
  if (run.exitCodes.length) throw new Error(`update-schema failed:\n${run.output.join("\n")}`);
  return dir;
}

/** What the panel's protected endpoints answer, through JSON as the browser gets it. */
async function endpoints(dir: string, api: Api): Promise<{ schemas: Schema.SchemasResponse; relations: Relations.RelationsData }> {
  if (api === "rest") {
    const json = (body: unknown) => ({ body });
    const schemas = await loadGeneratedModule(dir, "app/api/schemas/route.ts", { "next/server": { NextResponse: { json } } }).GET();
    const relations = await loadGeneratedModule(dir, "app/api/relations/route.ts", { "next/server": { NextResponse: { json } } }).GET();
    return JSON.parse(JSON.stringify({ schemas: schemas.body, relations: relations.body }));
  }
  const stubs = { "@/server/trpc/init": trpcRouterStub() };
  const schemas = await loadGeneratedModule(dir, "server/trpc/routers/schemas.ts", stubs).schemasRouter.get.call();
  const relations = await loadGeneratedModule(dir, "server/trpc/routers/relations.ts", stubs).relationsRouter.list.call();
  return JSON.parse(JSON.stringify({ schemas, relations }));
}

type Laid = { diagram: SchemaDiagram.Diagram; positions: Map<string, { x: number; y: number }> };

async function diagramOf(dir: string, api: Api): Promise<Laid> {
  const { schemas, relations } = await endpoints(dir, api);
  const diagram: SchemaDiagram.Diagram = loadGeneratedModule(dir, "lib/schema-diagram.ts").schemaDiagram(schemas, relations);
  const positions = loadGeneratedModule(dir, "lib/schema-diagram-layout.ts").layoutDiagram(diagram);
  return { diagram, positions };
}

const edgeFrom = (diagram: SchemaDiagram.Diagram, source: string, target: string) =>
  diagram.edges.filter((edge) => edge.source === source && edge.target === target);

/** A fingerprint of every file in the panel, to prove browsing writes nothing. */
function fingerprint(dir: string): string {
  const hash = crypto.createHash("sha256");
  const walk = (folder: string) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(file);
      else hash.update(path.relative(dir, file)).update(fs.readFileSync(file));
    }
  };
  walk(dir);
  return hash.digest("hex");
}

/** Builds and lays out the diagram, and checks that doing so ran no command and changed no file. */
async function browseReadOnly(dir: string, api: Api): Promise<Laid> {
  const commands = mockSpawnSync!.mock.calls.length;
  const before = fingerprint(dir);
  const laid = await diagramOf(dir, api);
  await diagramOf(dir, api);
  expect(mockSpawnSync!.mock.calls.length).toBe(commands);
  expect(fingerprint(dir)).toBe(before);
  return laid;
}

function expectEveryCardPlaced({ diagram, positions }: Laid) {
  expect([...positions.keys()].sort()).toEqual(diagram.cards.map((card) => card.id).sort());
}

// --- PostgreSQL + Prisma + REST -----------------------------------------------------------------

const PRISMA = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Tenant {
  id        Int        @id
  customers Customer[]
}

model Customer {
  tenantId Int
  id       Int
  tenant   Tenant  @relation(fields: [tenantId], references: [id])
  orders   Order[]

  @@id([tenantId, id])
}

model Order {
  id         Int      @id
  tenantId   Int      @map("tenant_id")
  customerId Int      @map("customer_id")
  customer   Customer @relation(fields: [tenantId, customerId], references: [tenantId, id])

  @@map("orders")
}

model Employee {
  id        Int        @id
  managerId Int?
  manager   Employee?  @relation("Management", fields: [managerId], references: [id])
  reports   Employee[] @relation("Management")
}

model Setting {
  key   String @id
  value String
}
`;

function postgresCatalog() {
  const column = (table: string, name: string, type: string, nullable = false) => ({
    schema_name: "public", table_name: table, column_name: name, data_type: type, nullable, default_value: null, generated: null, is_identity: false,
  });
  const constraint = (table: string, name: string, kind: string, columns: string[], ref?: { table: string; columns: string[] }) => ({
    schema_name: "public", table_name: table, constraint_name: name, kind, columns, definition: "",
    ref_schema: ref ? "public" : null, ref_table: ref?.table ?? null, ref_columns: ref?.columns ?? null, on_delete: ref ? "a" : null, on_update: ref ? "a" : null,
  });
  return catalogScriptOutput("postgresql", {
    searchPath: { rows: [{ schemas: JSON.stringify(["public"]) }] },
    columns: {
      rows: [
        column("Tenant", "id", "integer"),
        column("Customer", "tenantId", "integer"),
        column("Customer", "id", "integer"),
        column("orders", "id", "integer"),
        column("orders", "tenant_id", "integer"),
        column("orders", "customer_id", "integer"),
        column("Employee", "id", "integer"),
        column("Employee", "managerId", "integer", true),
        column("Setting", "key", "text"),
        column("Setting", "value", "text"),
        // A table only the database has, referencing a model's table.
        column("order_audit", "id", "integer"),
        column("order_audit", "order_id", "integer"),
      ],
    },
    constraints: {
      rows: [
        constraint("Tenant", "Tenant_pkey", "p", ["id"]),
        constraint("Customer", "Customer_pkey", "p", ["tenantId", "id"]),
        constraint("Customer", "Customer_tenantId_fkey", "f", ["tenantId"], { table: "Tenant", columns: ["id"] }),
        constraint("orders", "orders_pkey", "p", ["id"]),
        constraint("orders", "orders_tenant_id_customer_id_fkey", "f", ["tenant_id", "customer_id"], { table: "Customer", columns: ["tenantId", "id"] }),
        constraint("Employee", "Employee_pkey", "p", ["id"]),
        constraint("Employee", "Employee_managerId_fkey", "f", ["managerId"], { table: "Employee", columns: ["id"] }),
        constraint("Setting", "Setting_pkey", "p", ["key"]),
        constraint("order_audit", "order_audit_pkey", "p", ["id"]),
        constraint("order_audit", "order_audit_order_id_fkey", "f", ["order_id"], { table: "orders", columns: ["id"] }),
      ],
    },
    indexes: { rows: [] },
    routines: { rows: [] },
  });
}

describe("PostgreSQL + Prisma + REST", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await verifiedPanel({ orm: "prisma", schema: PRISMA, api: "rest" }, postgresCatalog());
  });

  test("every model and the database-only table is a card with its complete columns", async () => {
    const laid = await browseReadOnly(dir, "rest");
    expect(laid.diagram.cards.map((card) => card.id)).toEqual(["model:Tenant", "model:Customer", "model:Order", "model:Employee", "model:Setting", "table:public.order_audit"]);
    expect(laid.diagram.cards.find((card) => card.id === "model:Order")!.columns.map((c) => [c.name, c.primaryKey, c.foreignKey])).toEqual([
      ["id", true, false],
      ["tenant_id", false, true],
      ["customer_id", false, true],
    ]);
    expect(laid.diagram.cards.find((card) => card.id === "model:Employee")!.columns.find((c) => c.name === "managerId")).toMatchObject({ nullable: true });
    expectEveryCardPlaced(laid);
  });

  test("verified edges link the exact columns: composite in key order, self-relation and database-only key", async () => {
    const { diagram } = await diagramOf(dir, "rest");
    expect(edgeFrom(diagram, "model:Order", "model:Customer")).toEqual([
      expect.objectContaining({ precision: "columns", provenance: "verified", status: "match", pairs: [{ from: "tenant_id", to: "tenantId" }, { from: "customer_id", to: "id" }] }),
    ]);
    expect(edgeFrom(diagram, "model:Employee", "model:Employee")).toEqual([expect.objectContaining({ provenance: "verified", pairs: [{ from: "managerId", to: "id" }] })]);
    expect(edgeFrom(diagram, "table:public.order_audit", "model:Order")).toEqual([
      expect.objectContaining({ provenance: "verified", status: "verified-only", pairs: [{ from: "order_id", to: "id" }] }),
    ]);
    // The isolated model has no edge.
    expect(diagram.edges.some((edge) => edge.source === "model:Setting" || edge.target === "model:Setting")).toBe(false);
  });
});

// --- MySQL + Kysely + tRPC ----------------------------------------------------------------------

const MYSQL = `CREATE TABLE tenants (
  id INT PRIMARY KEY
);
CREATE TABLE customers (
  tenant_id INT NOT NULL,
  id INT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES tenants (id)
);
CREATE TABLE orders (
  id INT PRIMARY KEY,
  tenant_id INT NOT NULL,
  customer_id INT NOT NULL,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
CREATE TABLE employees (
  id INT PRIMARY KEY,
  manager_id INT NULL,
  FOREIGN KEY (manager_id) REFERENCES employees (id)
);
CREATE TABLE settings (
  name VARCHAR(40) PRIMARY KEY,
  value TEXT NOT NULL
);
`;

function mysqlCatalog({ withEmployeeKey }: { withEmployeeKey: boolean }) {
  const column = (table: string, name: string, type: string, nullable = false) => ({
    schema_name: "shop", table_name: table, column_name: name, data_type: type, is_nullable: nullable ? "YES" : "NO", default_value: null, generated: null, extra: "",
  });
  const key = (table: string, name: string, kind: string, columns: string[], ref?: { table: string; columns: string[] }) =>
    columns.map((column_name, i) => ({
      schema_name: "shop", table_name: table, constraint_name: name, kind, position: i + 1, column_name,
      ref_schema: ref ? "shop" : null, ref_table: ref?.table ?? null, ref_column: ref?.columns[i] ?? null,
      on_delete: ref ? "NO ACTION" : null, on_update: ref ? "NO ACTION" : null,
    }));
  return catalogScriptOutput("mysql", {
    columns: {
      rows: [
        column("tenants", "id", "int"),
        column("customers", "tenant_id", "int"),
        column("customers", "id", "int"),
        column("orders", "id", "int"),
        column("orders", "tenant_id", "int"),
        column("orders", "customer_id", "int"),
        column("employees", "id", "int"),
        column("employees", "manager_id", "int", true),
        column("settings", "name", "varchar(40)"),
        column("settings", "value", "text"),
      ],
    },
    keys: {
      rows: [
        ...key("tenants", "PRIMARY", "PRIMARY KEY", ["id"]),
        ...key("customers", "PRIMARY", "PRIMARY KEY", ["tenant_id", "id"]),
        ...key("customers", "customers_ibfk_1", "FOREIGN KEY", ["tenant_id"], { table: "tenants", columns: ["id"] }),
        ...key("orders", "PRIMARY", "PRIMARY KEY", ["id"]),
        ...key("orders", "orders_ibfk_1", "FOREIGN KEY", ["tenant_id", "customer_id"], { table: "customers", columns: ["tenant_id", "id"] }),
        ...key("employees", "PRIMARY", "PRIMARY KEY", ["id"]),
        ...(withEmployeeKey ? key("employees", "employees_ibfk_1", "FOREIGN KEY", ["manager_id"], { table: "employees", columns: ["id"] }) : []),
        ...key("settings", "PRIMARY", "PRIMARY KEY", ["name"]),
      ],
    },
    indexes: { rows: [] },
    checks: { error: "Table 'information_schema.CHECK_CONSTRAINTS' doesn't exist" },
    routines: { rows: [] },
    parameters: { rows: [] },
  });
}

describe("MySQL + Kysely + tRPC", () => {
  let dir: string;
  beforeAll(async () => {
    // The installed database lacks the self-relation's key: declared, but not verified.
    dir = await verifiedPanel({ orm: "pure-sql", schema: MYSQL, api: "trpc", provider: "mysql" }, mysqlCatalog({ withEmployeeKey: false }));
  });

  test("every table is a card, the isolated one included, and each edge carries its provenance", async () => {
    const laid = await browseReadOnly(dir, "trpc");
    expect(laid.diagram.cards.map((card) => card.id)).toEqual(["model:tenants", "model:customers", "model:orders", "model:employees", "model:settings"]);
    expectEveryCardPlaced(laid);
    expect(edgeFrom(laid.diagram, "model:orders", "model:customers")).toEqual([
      expect.objectContaining({ precision: "columns", provenance: "verified", pairs: [{ from: "tenant_id", to: "tenant_id" }, { from: "customer_id", to: "id" }] }),
    ]);
    expect(edgeFrom(laid.diagram, "model:employees", "model:employees")).toEqual([
      expect.objectContaining({ precision: "columns", provenance: "unverified", status: "declared-only", pairs: [{ from: "manager_id", to: "id" }] }),
    ]);
  });
});

// --- SQLite + Kysely + REST, a larger schema read from a real database ---------------------------

// Five tables shaped like the others, a key that names only the referenced table, and 40 more
// tables in chains of four so the layout has a representative size. One column per line, as the
// SQL parser reads CREATE TABLE statements.
const SQLITE = `CREATE TABLE "tenants" ("id" INTEGER PRIMARY KEY);
CREATE TABLE "customers" (
  "tenant_id" INTEGER NOT NULL REFERENCES "tenants"("id"),
  "id" INTEGER NOT NULL,
  PRIMARY KEY ("tenant_id", "id")
);
CREATE TABLE "orders" (
  "id" INTEGER PRIMARY KEY,
  "tenant_id" INTEGER NOT NULL,
  "customer_id" INTEGER NOT NULL,
  FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id")
);
CREATE TABLE "employees" (
  "id" INTEGER PRIMARY KEY,
  "manager_id" INTEGER REFERENCES "employees"("id")
);
CREATE TABLE "settings" ("name" TEXT PRIMARY KEY, "value" TEXT NOT NULL);
CREATE TABLE "legacy_links" (
  "id" INTEGER PRIMARY KEY,
  "customer_id" INTEGER NOT NULL,
  FOREIGN KEY ("customer_id") REFERENCES "customers"
);
${Array.from({ length: 40 }, (_, i) =>
  i % 4 === 0
    ? `CREATE TABLE "t${i}" (\n  "id" INTEGER PRIMARY KEY,\n  "label" TEXT NOT NULL,\n  "note" TEXT\n);`
    : `CREATE TABLE "t${i}" (\n  "id" INTEGER PRIMARY KEY,\n  "parent_id" INTEGER NOT NULL REFERENCES "t${i - 1}"("id"),\n  "label" TEXT NOT NULL\n);`,
).join("\n")}
`;

describe("SQLite + Kysely + REST", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await verifiedPanel({ orm: "pure-sql", schema: SQLITE, api: "rest" }, await sqliteCatalogOutput(SQLITE));
  });

  test("all 46 tables are placed, without overlaps, the same way every time", async () => {
    const laid = await browseReadOnly(dir, "rest");
    expect(laid.diagram.cards).toHaveLength(46);
    expectEveryCardPlaced(laid);
    const { CARD_WIDTH, cardHeight } = loadGeneratedModule(dir, "lib/schema-diagram-layout.ts");
    const boxes = laid.diagram.cards.map((card) => {
      const at = laid.positions.get(card.id)!;
      return { left: at.x, top: at.y, right: at.x + CARD_WIDTH, bottom: at.y + cardHeight(card) };
    });
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
    }
    const again = await diagramOf(dir, "rest");
    expect([...again.positions.entries()]).toEqual([...laid.positions.entries()]);
  });

  test("verified edges link the exact columns, and a key naming only the table links the cards", async () => {
    const { diagram } = await diagramOf(dir, "rest");
    expect(edgeFrom(diagram, "model:orders", "model:customers")).toEqual([
      expect.objectContaining({ precision: "columns", provenance: "verified", pairs: [{ from: "tenant_id", to: "tenant_id" }, { from: "customer_id", to: "id" }] }),
    ]);
    expect(edgeFrom(diagram, "model:employees", "model:employees")).toEqual([expect.objectContaining({ provenance: "verified", pairs: [{ from: "manager_id", to: "id" }] })]);
    // One column against a two-column primary key: the columns can't be paired, only the tables.
    expect(edgeFrom(diagram, "model:legacy_links", "model:customers")).toEqual([expect.objectContaining({ precision: "tables", pairs: [], provenance: "verified" })]);
    expect(edgeFrom(diagram, "model:t1", "model:t0")).toEqual([expect.objectContaining({ precision: "columns", pairs: [{ from: "parent_id", to: "id" }] })]);
  });
});

// --- Nothing at runtime reads the catalog ---------------------------------------------------------

test("the diagram's files read nothing but the endpoints' responses", () => {
  const dir = generatedProject({ orm: "pure-sql", api: "rest" });
  generateComponents("Acaraje", "rest", dir);
  for (const file of ["lib/schema-diagram.ts", "lib/schema-diagram-layout.ts", "components/routes/schemas/diagram.tsx", "components/routes/schemas/diagram-card.tsx"]) {
    const text = fs.readFileSync(path.join(dir, file), "utf-8");
    expect({ file, reads: /information_schema|pg_catalog|sqlite_master|pragma_|acaraje-catalog|@\/lib\/(db|prisma|parsed-schema|parsed-routines)|\bfetch\(|apiGet|writeFile/.test(text) }).toEqual({ file, reads: false });
  }
});
