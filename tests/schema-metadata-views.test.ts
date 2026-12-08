/**
 * Models and Relations metadata: the Relations endpoints join each relation with the foreign key
 * behind it (composite keys in key order, declared and verified), list the keys only the database
 * has, and the Schemas endpoints serve the published snapshot. All of it is read from
 * lib/parsed-schema.ts: no endpoint queries the database catalog.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { normalizeCatalog } from "../src/metadata/catalog";
import { verifiedSet } from "../src/metadata/snapshot";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { generateComponents } from "../src/steps/generate-components";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import writeParsedSchema from "../templates/lib/parsed-schema";
import { loadGeneratedModule } from "./helpers/generated-module";

const tmpDirs: string[] = [];
afterAll(() => tmpDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function panel(schema: PrismaSchema.ParsedSchema, metadata?: SchemaMetadata.Snapshot, api: "rest" | "trpc" = "rest") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-metadata-views-"));
  tmpDirs.push(dir);
  generateRestOfApi(api, dir);
  fs.writeFileSync(path.join(dir, "lib", "parsed-schema.ts"), writeParsedSchema(schema, metadata).toString());
  return dir;
}

function parse(kind: "prisma" | "sql", text: string): PrismaSchema.ParsedSchema {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-metadata-schema-"));
  tmpDirs.push(dir);
  const file = path.join(dir, kind === "prisma" ? "schema.prisma" : "schema.sql");
  fs.writeFileSync(file, text);
  return kind === "prisma" ? prismaParser(file) : sqlParser(file, "PostgreSql");
}

const relationsData = (dir: string): Relations.RelationsData => loadGeneratedModule(dir, "lib/schema-metadata.ts").relationsData();

const PRISMA = `
datasource db {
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
  tenant   Tenant  @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  orders   Order[]

  @@id([tenantId, id])
}

model Order {
  id         Int      @id
  tenantId   Int      @map("tenant_id")
  customerId Int      @map("customer_id")
  customer   Customer @relation(fields: [tenantId, customerId], references: [tenantId, id])
}
`;

describe("relations backed by Prisma foreign keys", () => {
  const schema = parse("prisma", PRISMA);

  test("join each relation with its declared key, composite columns in key order", () => {
    const data = relationsData(panel(schema));
    const order = data.relations.find((r) => r.from === "Order" && r.fromField === "customer")!;
    expect(order.columnPairs).toEqual([
      { from: "tenant_id", to: "tenantId" },
      { from: "customer_id", to: "id" },
    ]);
    expect(order.foreignKey).toMatchObject({ status: "unverified", declared: { columns: ["tenant_id", "customer_id"] }, verified: null });
    expect(data.relations.find((r) => r.from === "Customer" && r.fromField === "tenant")!.foreignKey).toMatchObject({
      declared: { onDelete: "CASCADE" },
    });
    expect(data.verification).toEqual({ status: "unverified", reason: "The database catalog hasn't been read yet." });
  });

});

describe("relations from SQL foreign keys, verified against the catalog", () => {
  const SQL = `
CREATE TABLE customers (
  tenant_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL
);
`;
  const schema = parse("sql", SQL);
  const row = (table: string, _position: number, name: string) => ({ schema_name: "public", table_name: table, column_name: name, data_type: "integer", nullable: false, default_value: null, generated: null, is_identity: false });
  const catalog = normalizeCatalog("postgresql", {
    searchPath: { rows: [{ schemas: JSON.stringify(["public"]) }] },
    columns: {
      rows: [
        row("customers", 1, "tenant_id"),
        row("customers", 2, "id"),
        row("orders", 1, "id"),
        row("orders", 2, "tenant_id"),
        row("orders", 3, "customer_id"),
        row("audit", 1, "id"),
        row("audit", 2, "order_id"),
      ],
    },
    constraints: {
      rows: [
        { schema_name: "public", table_name: "customers", constraint_name: "customers_pkey", kind: "p", columns: ["tenant_id", "id"], definition: "PRIMARY KEY (tenant_id, id)", ref_schema: null, ref_table: null, ref_columns: null, on_delete: null, on_update: null },
        { schema_name: "public", table_name: "orders", constraint_name: "orders_pkey", kind: "p", columns: ["id"], definition: "PRIMARY KEY (id)", ref_schema: null, ref_table: null, ref_columns: null, on_delete: null, on_update: null },
        { schema_name: "public", table_name: "orders", constraint_name: "orders_customer_fkey", kind: "f", columns: ["tenant_id", "customer_id"], definition: "", ref_schema: "public", ref_table: "customers", ref_columns: ["tenant_id", "id"], on_delete: "r", on_update: "a" },
        { schema_name: "public", table_name: "audit", constraint_name: "audit_pkey", kind: "p", columns: ["id"], definition: "PRIMARY KEY (id)", ref_schema: null, ref_table: null, ref_columns: null, on_delete: null, on_update: null },
        { schema_name: "public", table_name: "audit", constraint_name: "audit_order_fkey", kind: "f", columns: ["order_id"], definition: "", ref_schema: "public", ref_table: "orders", ref_columns: ["id"], on_delete: "c", on_update: "a" },
      ],
    },
    indexes: { rows: [] },
    routines: { rows: [] },
  });

  test("the catalog fixture normalizes", () => {
    expect(catalog.ok).toBe(true);
  });

  const set = catalog.ok ? verifiedSet({ orm: "pure-sql", schema, fullSchema: schema }, catalog.catalog, { now: new Date("2026-12-07T12:00:00.000Z") }) : null;

  test("shows the declared and the verified key when the database differs", () => {
    const data = relationsData(panel(schema, set!.schemaMetadata));
    const orders = data.relations.find((r) => r.from === "orders" && r.to === "customers")!;
    expect(orders.columnPairs).toEqual([
      { from: "tenant_id", to: "tenant_id" },
      { from: "customer_id", to: "id" },
    ]);
    expect(orders.foreignKey).toMatchObject({
      status: "differs",
      differences: ["onDelete"],
      declared: { onDelete: "CASCADE" },
      verified: { name: "orders_customer_fkey", onDelete: "RESTRICT" },
    });
    expect(data.verification).toEqual({ status: "verified", verifiedAt: "2026-12-07T12:00:00.000Z", dialect: "postgresql" });
  });

  test("lists a foreign key only the database has", () => {
    const data = relationsData(panel(schema, set!.schemaMetadata));
    expect(data.databaseOnly).toEqual([
      expect.objectContaining({ table: "audit", model: "audit", foreignKey: expect.objectContaining({ status: "verified-only", verified: expect.objectContaining({ name: "audit_order_fkey" }) }) }),
    ]);
  });
});

describe("the endpoints", () => {
  const schema = parse("prisma", PRISMA);

  test("both API layers serve the snapshot from lib/parsed-schema.ts and never import a database client", () => {
    for (const api of ["rest", "trpc"] as const) {
      const dir = panel(schema, undefined, api);
      const files = api === "rest" ? ["app/api/schemas/route.ts", "app/api/relations/route.ts"] : ["server/trpc/routers/schemas.ts", "server/trpc/routers/relations.ts"];
      for (const file of [...files, "lib/schema-metadata.ts"]) {
        const text = fs.readFileSync(path.join(dir, file), "utf-8");
        expect({ file, db: /@\/lib\/(db|prisma)|acaraje-catalog/.test(text) }).toEqual({ file, db: false });
      }
      const schemas = fs.readFileSync(path.join(dir, files[0]), "utf-8");
      expect(schemas).toContain("metadata: schemaMetadata");
    }
  });

  test("the REST schemas route returns the metadata snapshot", async () => {
    const dir = panel(schema);
    const json = (body: unknown) => ({ body });
    const route = loadGeneratedModule(dir, "app/api/schemas/route.ts", { "next/server": { NextResponse: { json } } });
    const response = await route.GET();
    expect(response.body.metadata).toMatchObject({ verification: { status: "unverified" } });
    expect(response.body.metadata.tables.map((t: SchemaMetadata.TableMetadata) => t.model)).toEqual(["Tenant", "Customer", "Order"]);
  });
});

describe("the Models and Relations pages", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-metadata-components-"));
  tmpDirs.push(dir);
  generateComponents("Acaraje", "rest", dir);
  const read = (file: string) => fs.readFileSync(path.join(dir, "components", "routes", file), "utf-8");

  test("search models by their columns and list tables only the database has", () => {
    const calls = read("schemas/[[api-calls]].tsx");
    expect(calls).toContain("columnNames(table)");
    expect(calls).toContain("table.model === null");
    expect(read("schemas/models.tsx")).toContain("In the database only");
  });

  test("tell details the database doesn't report from details that couldn't be read, and both from none", () => {
    const metadata = read("schemas/metadata.tsx");
    expect(metadata).toContain("This database doesn't report these details");
    expect(metadata).toContain("These details couldn't be read");
    expect(metadata).toContain("None.");
    // Original expressions and both values of a difference.
    expect(metadata).toContain('"CHECK (" + item.declared.expression + ")"');
    expect(metadata).toContain("<Differing");
  });

  test("filter relations by type and by the state of their foreign key", () => {
    const index = read("relations/index.tsx");
    expect(index).toContain("keyFilter");
    expect(read("relations/relations-constants.ts")).toContain('{ value: "differs", label: "Differs in the database" }');
    expect(index).toContain("Foreign keys only the database has");
  });
});
