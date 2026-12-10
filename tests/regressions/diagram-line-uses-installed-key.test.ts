/**
 * Regression (PR #29 audit): a solid (verified) line in the Models diagram must link the columns
 * and the table of the key the database has. When the installed key differed from the declared one,
 * the line still used the declared column pairs while claiming verified provenance, so it pointed
 * at the opposite columns from the installed key.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../../src/steps/generate-components";
import { loadGeneratedModule } from "../helpers/generated-module";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-diagram-installed-key-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
generateComponents("Acaraje", "rest", dir);
const schemaDiagram = (schemas: Schema.SchemasResponse, relations: Relations.RelationsData): SchemaDiagram.Diagram =>
  loadGeneratedModule(dir, "lib/schema-diagram.ts").schemaDiagram(schemas, relations);

type Key = SchemaMetadata.ForeignKey;
const fk = (columns: string[], table: string, references: string[]): Key => ({
  name: "orders_customer_fkey",
  columns,
  references: { schema: "public", table, columns: references },
  onDelete: null,
  onUpdate: null,
});
const column = (name: string): SchemaMetadata.Compared<SchemaMetadata.Column> => {
  const value = { name, field: name, type: "integer", nullable: false, default: null, generated: null, autoIncrement: false };
  return { status: "match", declared: value, verified: value, differences: [] };
};
const table = (name: string, columns: string[], primaryKey: string[], foreignKeys: SchemaMetadata.Compared<Key>[] = []): SchemaMetadata.TableMetadata => ({
  model: name,
  schema: "public",
  name,
  status: "match",
  columns: columns.map(column),
  primaryKey: { status: "match", declared: { name: null, columns: primaryKey }, verified: { name: null, columns: primaryKey }, differences: [] },
  uniques: [],
  checks: [],
  indexes: [],
  foreignKeys,
  unparsed: [],
});
const model = (name: string): Schema.Model => ({ name, fields: [], indexes: [] });

function inputs(key: SchemaMetadata.Compared<Key>) {
  // Cast: the repository's root global.d.ts trails the panel's, which has Schema.SchemaData.relations.
  const schemas = {
    models: [model("customers"), model("accounts"), model("orders")],
    enums: [],
    relations: [],
    datasource: { provider: "postgresql", url: "" },
    generator: null,
    metadata: {
      verification: { status: "verified", verifiedAt: "2026-12-09T12:00:00.000Z", dialect: "postgresql" },
      tables: [
        table("customers", ["tenant_id", "id"], ["tenant_id", "id"]),
        table("accounts", ["tenant_id", "id"], ["tenant_id", "id"]),
        table("orders", ["id", "a", "b"], ["id"], [key]),
      ],
      unavailable: [],
    },
  } as Schema.SchemasResponse;
  const relations: Relations.RelationsData = {
    // The Relations response pairs the columns as the schema declares them.
    relations: [{ from: "orders", fromField: "a", to: "customers", type: "many-to-one", columnPairs: [{ from: "a", to: "tenant_id" }, { from: "b", to: "id" }], foreignKey: key }],
    databaseOnly: [],
    verification: schemas.metadata.verification,
  };
  return { schemas, relations };
}

const declared = fk(["a", "b"], "customers", ["tenant_id", "id"]);

test("a key the database pairs differently is drawn with the installed pairs", () => {
  const key = { status: "differs" as const, declared, verified: fk(["a", "b"], "customers", ["id", "tenant_id"]), differences: ["references"] };
  const { schemas, relations } = inputs(key);
  expect(schemaDiagram(schemas, relations).edges).toEqual([
    expect.objectContaining({ source: "model:orders", target: "model:customers", provenance: "verified", precision: "columns", pairs: [{ from: "a", to: "id" }, { from: "b", to: "tenant_id" }] }),
  ]);
});

test("a key the database points at another table is drawn to that table", () => {
  const key = { status: "differs" as const, declared, verified: fk(["a", "b"], "accounts", ["tenant_id", "id"]), differences: ["references"] };
  const { schemas, relations } = inputs(key);
  expect(schemaDiagram(schemas, relations).edges).toEqual([
    expect.objectContaining({ source: "model:orders", target: "model:accounts", provenance: "verified", pairs: [{ from: "a", to: "tenant_id" }, { from: "b", to: "id" }] }),
  ]);
});

test("a key only the schema declares keeps the declared pairs, as an unverified line", () => {
  const key = { status: "declared-only" as const, declared, verified: null, differences: [] };
  const { schemas, relations } = inputs(key);
  expect(schemaDiagram(schemas, relations).edges).toEqual([
    expect.objectContaining({ target: "model:customers", provenance: "unverified", pairs: [{ from: "a", to: "tenant_id" }, { from: "b", to: "id" }] }),
  ]);
});
