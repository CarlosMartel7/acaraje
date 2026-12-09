/**
 * Regression (PR #29 audit): two tables with the same name in different schemas (sales.orders and
 * support.orders, both only in the database) must keep their own foreign keys in the Models
 * diagram. The Relations response gave a database-only key's table without its schema and the
 * diagram took the first table with that name, so both keys started on the sales card; the cards
 * were labelled alike, and Open in List (and the List itself) selected a table by name alone.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../../src/steps/generate-components";
import { generateRestOfApi } from "../../src/steps/generate-rest-of-api";
import { sqlParser } from "../../src/steps/sql-parser";
import writeParsedSchema from "../../templates/lib/parsed-schema";
import { loadGeneratedModule } from "../helpers/generated-module";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-diagram-same-named-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

fs.writeFileSync(path.join(dir, "schema.sql"), `CREATE TABLE customers (\n  id INTEGER PRIMARY KEY\n);\nCREATE TABLE tickets (\n  id INTEGER PRIMARY KEY\n);\n`);
const schema = sqlParser(path.join(dir, "schema.sql"), "PostgreSql");

const column = (name: string): SchemaMetadata.Compared<SchemaMetadata.Column> => {
  const value = { name, field: null, type: "integer", nullable: false, default: null, generated: null, autoIncrement: false };
  return { status: "verified-only", declared: null, verified: value, differences: [] };
};
const modelTable = (name: string): SchemaMetadata.TableMetadata => {
  const value = { name: "id", field: "id", type: "INTEGER", nullable: false, default: null, generated: null, autoIncrement: false };
  return {
    model: name, schema: "public", name, status: "match",
    columns: [{ status: "match", declared: value, verified: value, differences: [] }],
    primaryKey: { status: "match", declared: { name: null, columns: ["id"] }, verified: { name: null, columns: ["id"] }, differences: [] },
    uniques: [], checks: [], indexes: [], foreignKeys: [], unparsed: [],
  };
};
const databaseOnly = (tableSchema: string, references: string, via: string): SchemaMetadata.TableMetadata => ({
  model: null, schema: tableSchema, name: "orders", status: "verified-only",
  columns: [column("id"), column(via)],
  primaryKey: { status: "verified-only", declared: null, verified: { name: null, columns: ["id"] }, differences: [] },
  uniques: [], checks: [], indexes: [],
  foreignKeys: [{
    status: "verified-only", declared: null, differences: [],
    verified: { name: tableSchema + "_orders_fkey", columns: [via], references: { schema: "public", table: references, columns: ["id"] }, onDelete: null, onUpdate: null },
  }],
  unparsed: [],
});
const metadata: SchemaMetadata.Snapshot = {
  verification: { status: "verified", verifiedAt: "2026-12-09T12:00:00.000Z", dialect: "postgresql" },
  tables: [modelTable("customers"), modelTable("tickets"), databaseOnly("sales", "customers", "customer_id"), databaseOnly("support", "tickets", "ticket_id")],
  unavailable: [],
};

generateRestOfApi("rest", dir);
generateComponents("Acaraje", "rest", dir);
fs.writeFileSync(path.join(dir, "lib", "parsed-schema.ts"), writeParsedSchema(schema, metadata).toString());

async function diagram(): Promise<SchemaDiagram.Diagram> {
  const json = (body: unknown) => ({ body });
  const schemas = (await loadGeneratedModule(dir, "app/api/schemas/route.ts", { "next/server": { NextResponse: { json } } }).GET()).body;
  const relations = loadGeneratedModule(dir, "lib/schema-metadata.ts").relationsData();
  return loadGeneratedModule(dir, "lib/schema-diagram.ts").schemaDiagram(JSON.parse(JSON.stringify(schemas)), JSON.parse(JSON.stringify(relations)));
}

test("each same-named table keeps its own foreign key", async () => {
  const { edges } = await diagram();
  expect(edges.map(({ source, target, pairs }) => ({ source, target, pairs }))).toEqual([
    { source: "table:sales.orders", target: "model:customers", pairs: [{ from: "customer_id", to: "id" }] },
    { source: "table:support.orders", target: "model:tickets", pairs: [{ from: "ticket_id", to: "id" }] },
  ]);
});

test("the Relations response names the schema of a database-only key's table", () => {
  const { databaseOnly: keys } = loadGeneratedModule(dir, "lib/schema-metadata.ts").relationsData();
  expect(keys.map((key: Relations.DatabaseOnlyForeignKey) => [key.schema, key.table])).toEqual([["sales", "orders"], ["support", "orders"]]);
});

test("same-named cards are labelled with their schema", async () => {
  const { cards } = await diagram();
  expect(cards.map((card) => card.title)).toEqual(["customers", "tickets", "sales.orders", "support.orders"]);
  expect(cards.slice(2).map((card) => card.schema)).toEqual(["sales", "support"]);
});

test("Open in List and the List select a database-only table by schema and name", () => {
  const read = (file: string) => fs.readFileSync(path.join(dir, "components", "routes", "schemas", file), "utf-8");
  expect(read("diagram.tsx")).toContain('params.set("schema", card.schema)');
  const calls = read("[[api-calls]].tsx");
  expect(calls).toContain('params.set("schema", table.schema)');
  expect(calls).toMatch(/table\.name === selectedTableName && \(selectedTableSchema === "" \|\| table\.schema === selectedTableSchema\)/);
  expect(read("models.tsx")).toContain("onSelectTable(table)");
  expect(read("index.tsx")).toContain('searchParams.get("schema")');
});
