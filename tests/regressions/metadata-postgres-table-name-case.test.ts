/**
 * PostgreSQL table names are case-sensitive once quoted: "Customer" and customer are two tables.
 * An unquoted name folds to lowercase, so CREATE TABLE Customer creates customer. Prisma always
 * quotes its names. The viewer must verify a model only against the table PostgreSQL would use,
 * never a table that merely differs in case.
 */
import { normalizeCatalog } from "../../src/metadata/catalog";
import { reconcileTables } from "../../src/metadata/reconcile";
import { declareSqlTables } from "../../src/metadata/sql-declarations";

const table = (name: string): SchemaMetadata.Table => ({
  schema: null,
  name,
  columns: [{ name: "id", field: "id", type: null, nullable: false, default: null, generated: null, autoIncrement: false }],
  primaryKey: { name: null, columns: ["id"] },
  uniques: [],
  checks: [],
  indexes: [],
  foreignKeys: [],
  unparsed: [],
});

// The catalog of a database whose only table is public.<name>.
function catalog(name: string): SchemaMetadata.Catalog {
  const result = normalizeCatalog("postgresql", {
    searchPath: { rows: [{ schemas: '["public"]' }] },
    columns: { rows: [{ schema_name: "public", table_name: name, column_name: "id", data_type: "integer", nullable: false, default_value: null, generated: null, is_identity: false }] },
    constraints: { rows: [] },
    indexes: { rows: [] },
    routines: { rows: [] },
  });
  if (!result.ok) throw new Error(result.error);
  return result.catalog;
}

const reconcile = (declared: SchemaMetadata.Table, installed: SchemaMetadata.Catalog, sqlDeclarations: boolean) =>
  reconcileTables([{ model: "Customer", table: declared }], installed, { sqlDeclarations, dialect: "postgresql" }).map((t) => [
    t.model,
    t.name,
    t.status,
  ]);

test('a Prisma model\'s table "Customer" is not verified by the table customer', () => {
  expect(reconcile(table("Customer"), catalog("customer"), false)).toEqual([
    ["Customer", "Customer", "declared-only"],
    [null, "customer", "verified-only"],
  ]);
});

test('a quoted "Customer" in schema.sql is not verified by the table customer', () => {
  const declared = declareSqlTables('CREATE TABLE "Customer" (id integer PRIMARY KEY);', "PostgreSql").get("Customer")!;
  expect(reconcile(declared, catalog("customer"), true)).toEqual([
    ["Customer", "Customer", "declared-only"],
    [null, "customer", "verified-only"],
  ]);
});

test("an unquoted Customer in schema.sql is the table customer, and is verified by it", () => {
  const declared = declareSqlTables("CREATE TABLE Customer (id integer NOT NULL);", "PostgreSql").get("Customer")!;
  expect(declared.name).toBe("customer");
  expect(reconcile(declared, catalog("customer"), true)).toEqual([["Customer", "customer", "match"]]);
  expect(reconcile(declared, catalog("Customer"), true)).toEqual([
    ["Customer", "customer", "declared-only"],
    [null, "Customer", "verified-only"],
  ]);
});
