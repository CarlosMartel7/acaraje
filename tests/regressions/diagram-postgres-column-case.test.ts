/**
 * Regression (PR #29 audit): in PostgreSQL a quoted "TENANTID" and "tenantId" are different
 * columns, so a key naming TENANTID must not be drawn to the tenantId row. The diagram matched
 * column names case-insensitively for every database and returned an exact column edge. Matching
 * now follows the dialect: exact in PostgreSQL (and when the dialect is unknown), case-insensitive
 * in MySQL and SQLite; an endpoint it can't match falls back to a card-to-card edge.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../../src/steps/generate-components";
import { loadGeneratedModule } from "../helpers/generated-module";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-diagram-column-case-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
generateComponents("Acaraje", "rest", dir);
const schemaDiagram = (schemas: Schema.SchemasResponse, relations: Relations.RelationsData): SchemaDiagram.Diagram =>
  loadGeneratedModule(dir, "lib/schema-diagram.ts").schemaDiagram(schemas, relations);

const column = (name: string): SchemaMetadata.Compared<SchemaMetadata.Column> => {
  const value = { name, field: name, type: "integer", nullable: false, default: null, generated: null, autoIncrement: false };
  return { status: "match", declared: value, verified: value, differences: [] };
};
const key = (columns: string[], references: string[]): SchemaMetadata.ForeignKey => ({
  name: "orders_tenant_fkey",
  columns,
  references: { schema: null, table: "tenants", columns: references },
  onDelete: null,
  onUpdate: null,
});
const table = (name: string, columns: string[], foreignKeys: SchemaMetadata.Compared<SchemaMetadata.ForeignKey>[] = []): SchemaMetadata.TableMetadata => ({
  model: name, schema: null, name, status: "match",
  columns: columns.map(column),
  primaryKey: { status: "match", declared: { name: null, columns: ["id"] }, verified: { name: null, columns: ["id"] }, differences: [] },
  uniques: [], checks: [], indexes: [], foreignKeys, unparsed: [],
});

/** orders.tenantId holds the key's column, which the catalog spells TENANTID (and tenants.ID for id). */
function inputs(verification: SchemaMetadata.Verification, provider: string) {
  const installed = key(["TENANTID"], ["ID"]);
  const foreignKey = { status: "match" as const, declared: installed, verified: installed, differences: [] };
  // Cast: the repository's root global.d.ts trails the panel's, which has Schema.SchemaData.relations.
  const schemas = {
    models: [{ name: "tenants", fields: [], indexes: [] }, { name: "orders", fields: [], indexes: [] }],
    enums: [],
    relations: [],
    datasource: { provider, url: "" },
    generator: null,
    metadata: { verification, tables: [table("tenants", ["id"]), table("orders", ["id", "tenantId"], [foreignKey])], unavailable: [] },
  } as Schema.SchemasResponse;
  const relations: Relations.RelationsData = {
    relations: [{ from: "orders", fromField: "tenant", to: "tenants", type: "many-to-one", columnPairs: [{ from: "TENANTID", to: "ID" }], foreignKey }],
    databaseOnly: [],
    verification,
  };
  return schemaDiagram(schemas, relations).edges;
}

const verified = (dialect: SchemaMetadata.Dialect): SchemaMetadata.Verification => ({ status: "verified", verifiedAt: "2026-12-09T12:00:00.000Z", dialect });
const unverified: SchemaMetadata.Verification = { status: "unverified", reason: "The database catalog hasn't been read yet." };

test("PostgreSQL: a differently cased name is another column, so only the cards are linked", () => {
  expect(inputs(verified("postgresql"), "postgresql")).toEqual([expect.objectContaining({ precision: "tables", pairs: [] })]);
  expect(inputs(unverified, "postgresql")).toEqual([expect.objectContaining({ precision: "tables", pairs: [] })]);
});

test("an unknown dialect matches exactly too", () => {
  expect(inputs(unverified, "sqlserver")).toEqual([expect.objectContaining({ precision: "tables", pairs: [] })]);
});

test.each(["mysql", "sqlite"] as const)("%s: names compare case-insensitively, as the database does", (dialect) => {
  for (const verification of [verified(dialect), unverified]) {
    expect(inputs(verification, dialect)).toEqual([expect.objectContaining({ precision: "columns", pairs: [{ from: "tenantId", to: "id" }] })]);
  }
});
