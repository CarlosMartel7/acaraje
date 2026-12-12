/**
 * A catalog section that couldn't be read (MySQL before 8.0.16 keeps no CHECK constraints; a
 * generation expression the user may not read) must never look like a confirmed removal: the
 * schema's declarations in that section stay unverified, instead of becoming "schema only" or a
 * difference.
 */
import { reconcileTables } from "../../src/metadata/reconcile";

const declared: SchemaMetadata.Table = {
  schema: null,
  name: "products",
  columns: [
    { name: "id", field: null, type: "int", nullable: false, default: null, generated: null, autoIncrement: true },
    { name: "total", field: null, type: "int", nullable: false, default: null, generated: "price * quantity", autoIncrement: false },
  ],
  primaryKey: { name: null, columns: ["id"] },
  uniques: [],
  checks: [{ name: "price_positive", column: null, expression: "price > 0" }],
  indexes: [],
  foreignKeys: [],
  unparsed: [],
};

// The same table as a MySQL catalog read reports it when neither CHECKs nor generation
// expressions could be read: no checks, and no expression on the generated column.
const installed: SchemaMetadata.Table = {
  ...declared,
  schema: "shop",
  columns: declared.columns.map((column) => ({ ...column, generated: null })),
  checks: [],
};

const catalog: SchemaMetadata.Catalog = {
  dialect: "mysql",
  tables: [installed],
  routines: [],
  views: [],
  unavailable: [
    { section: "checks", kind: "unsupported", reason: "MySQL before 8.0.16 doesn't keep them." },
    { section: "generated", kind: "inaccessible", reason: "generation expressions couldn't be read" },
  ],
};

test("declarations in a section the catalog couldn't read stay unverified", () => {
  const [products] = reconcileTables([{ model: "Product", table: declared }], catalog, { sqlDeclarations: true, dialect: "mysql" });

  expect(products.checks).toEqual([
    { status: "unverified", declared: declared.checks[0], verified: null, differences: [] },
  ]);
  const total = products.columns.find((column) => column.declared?.name === "total")!;
  expect(total).toMatchObject({ status: "match", differences: [] });
  expect(products.status).toBe("match");
});
