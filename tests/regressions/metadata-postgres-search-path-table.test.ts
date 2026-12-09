/**
 * PostgreSQL resolves an unqualified table name through the connection's search path: the first
 * schema in it that has the table wins, and a table in a schema outside it isn't the panel's. The
 * viewer must verify a model against that same table, never a same-named table chosen because it
 * sits in `public`.
 */
import { normalizeCatalog } from "../../src/metadata/catalog";
import { reconcileTables } from "../../src/metadata/reconcile";

const declared: SchemaMetadata.Table = {
  schema: null,
  name: "Customer",
  columns: [{ name: "id", field: "id", type: null, nullable: false, default: null, generated: null, autoIncrement: false }],
  primaryKey: { name: null, columns: ["id"] },
  uniques: [],
  checks: [],
  indexes: [],
  foreignKeys: [],
  unparsed: [],
};

function catalog(searchPath: string[], schemas: string[]): SchemaMetadata.Catalog {
  const column = (schema: string) => ({ schema_name: schema, table_name: "Customer", column_name: "id", data_type: "integer", nullable: false, default_value: null, generated: null, is_identity: false });
  const result = normalizeCatalog("postgresql", {
    searchPath: { rows: [{ schemas: JSON.stringify(searchPath) }] },
    columns: { rows: schemas.map(column) },
    constraints: { rows: [] },
    indexes: { rows: [] },
    routines: { rows: [] },
  });
  if (!result.ok) throw new Error(result.error);
  return result.catalog;
}

const reconcile = (installed: SchemaMetadata.Catalog) =>
  reconcileTables([{ model: "Customer", table: declared }], installed, { sqlDeclarations: false, dialect: "postgresql" }).map((table) => [
    table.model,
    table.schema,
    table.status,
  ]);

test("the first schema in the search path that has the table is the one verified", () => {
  expect(reconcile(catalog(["sales", "public"], ["public", "sales"]))).toEqual([
    ["Customer", "sales", "differs"],
    [null, "public", "verified-only"],
  ]);
});

test("a same-named table outside the search path never verifies the model", () => {
  expect(reconcile(catalog(["sales"], ["public"]))).toEqual([
    ["Customer", null, "declared-only"],
    [null, "public", "verified-only"],
  ]);
});
