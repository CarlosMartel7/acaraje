import { code } from "ts-poet";

/**
 * lib/schema-diagram.ts: maps what the protected Schemas and Relations endpoints already serve to
 * the Models diagram's cards and edges. A pure function of those responses: it reads no catalog,
 * no file and no database, so the diagram can never show more, or other, metadata than the List.
 *
 * An edge links columns only when the metadata pairs them and both cards have those columns;
 * otherwise it links the two cards and says the column mapping is unavailable.
 */
export const writeSchemaDiagramLib = () => code`
type Pair = { from: string; to: string };

const VERIFIED: SchemaMetadata.Provenance[] = ["match", "differs", "verified-only"];

const modelCardId = (model: string) => "model:" + model;
const tableCardId = (table: SchemaMetadata.TableMetadata) =>
  table.model !== null ? modelCardId(table.model) : "table:" + (table.schema ?? "") + "." + table.name;

// The database's value when the catalog confirmed it, the schema's otherwise.
const shown = <T,>(item: SchemaMetadata.Compared<T>): T => (item.verified ?? item.declared)!;

function tableCard(table: SchemaMetadata.TableMetadata): SchemaDiagram.Card {
  const primaryKey = new Set(table.primaryKey ? shown(table.primaryKey).columns : []);
  const foreignKey = new Set(table.foreignKeys.flatMap((key) => shown(key).columns));
  return {
    id: tableCardId(table),
    model: table.model,
    table: table.name,
    title: table.model ?? table.name,
    status: table.status,
    columns: table.columns.map((item) => {
      const column = shown(item);
      return {
        name: column.name,
        type: column.type,
        nullable: column.nullable,
        primaryKey: primaryKey.has(column.name),
        foreignKey: foreignKey.has(column.name),
      };
    }),
  };
}

// A model the snapshot has no table for (written before declarations were recorded): its scalar fields.
function modelCard(model: Schema.Model, modelNames: Set<string>): SchemaDiagram.Card {
  const foreignKey = new Set(model.fields.flatMap((field) => field.relationFields ?? []));
  return {
    id: modelCardId(model.name),
    model: model.name,
    table: null,
    title: model.name,
    status: null,
    columns: model.fields
      .filter((field) => !modelNames.has(field.type))
      .map((field) => ({
        name: field.name,
        type: field.type + (field.isList ? "[]" : ""),
        nullable: !field.isRequired,
        primaryKey: field.isId,
        foreignKey: foreignKey.has(field.name),
      })),
  };
}

// The card's own spelling of a column (MySQL and SQLite compare names case-insensitively), or null.
function columnOf(card: SchemaDiagram.Card, name: string): string | null {
  const exact = card.columns.find((column) => column.name === name);
  if (exact) return exact.name;
  const folded = card.columns.filter((column) => column.name.toLowerCase() === name.toLowerCase());
  return folded.length === 1 ? folded[0].name : null;
}

/**
 * The pairs drawn between the two cards, in key order, or [] when any end is unknown. A key that
 * names no referenced columns references the target's primary key, as SQL defines it.
 */
function resolvePairs(pairs: Pair[], source: SchemaDiagram.Card, target: SchemaDiagram.Card, targetTable: SchemaMetadata.TableMetadata | undefined): Pair[] {
  if (pairs.length === 0) return [];
  const primaryKey = targetTable?.primaryKey ? shown(targetTable.primaryKey).columns : [];
  const resolved: Pair[] = [];
  for (const [i, pair] of pairs.entries()) {
    const to = pair.to || (primaryKey.length === pairs.length ? primaryKey[i] : "");
    const fromColumn = columnOf(source, pair.from);
    const toColumn = to ? columnOf(target, to) : null;
    if (!fromColumn || !toColumn) return [];
    resolved.push({ from: fromColumn, to: toColumn });
  }
  return resolved;
}

function provenanceOf(key: SchemaMetadata.Compared<SchemaMetadata.ForeignKey> | null): SchemaDiagram.Provenance {
  return key && VERIFIED.includes(key.status) ? "verified" : "unverified";
}

function edge(
  id: string,
  source: SchemaDiagram.Card,
  target: SchemaDiagram.Card,
  pairs: Pair[],
  key: SchemaMetadata.Compared<SchemaMetadata.ForeignKey> | null,
  extra: { label: string; type: SchemaDiagram.Edge["type"] },
): SchemaDiagram.Edge {
  return {
    id,
    source: source.id,
    target: target.id,
    pairs,
    precision: pairs.length > 0 ? "columns" : "tables",
    provenance: provenanceOf(key),
    status: key?.status ?? null,
    differences: key?.differences ?? [],
    name: key ? shown(key).name : null,
    label: extra.label,
    type: extra.type,
  };
}

/**
 * Every model (isolated ones included), then every table only the database has, as cards in the
 * order the metadata lists them; then one edge per relation and per foreign key only the database
 * has. The same input always gives the same diagram.
 */
export function schemaDiagram(schemas: Schema.SchemasResponse, relations: Relations.RelationsData): SchemaDiagram.Diagram {
  const modelNames = new Set(schemas.models.map((model) => model.name));
  const tables = schemas.metadata.tables;
  const tableOfModel = new Map(tables.filter((table) => table.model !== null).map((table) => [table.model!, table]));

  const cards = [
    ...schemas.models.map((model) => {
      const table = tableOfModel.get(model.name);
      return table ? tableCard(table) : modelCard(model, modelNames);
    }),
    ...tables.filter((table) => table.model === null).map(tableCard),
  ];
  const cardById = new Map(cards.map((card) => [card.id, card]));
  const cardOfModel = (model: string) => cardById.get(modelCardId(model));

  const edges: SchemaDiagram.Edge[] = [];
  for (const relation of relations.relations) {
    const source = cardOfModel(relation.from);
    const target = cardOfModel(relation.to);
    if (!source || !target) continue;
    const pairs = resolvePairs(relation.columnPairs, source, target, tableOfModel.get(relation.to));
    edges.push(edge("relation:" + relation.from + "." + relation.fromField, source, target, pairs, relation.foreignKey, {
      label: relation.from + "." + relation.fromField,
      type: relation.type,
    }));
  }

  for (const [i, { model, table: tableName, foreignKey }] of relations.databaseOnly.entries()) {
    const value = shown(foreignKey);
    const sourceTable = model !== null ? tableOfModel.get(model) : tables.find((table) => table.model === null && table.name === tableName);
    const targetTable = tables.find(
      (table) => table.name === value.references.table && (value.references.schema === null || table.schema === null || table.schema === value.references.schema),
    );
    // A key into a table outside the panel's metadata has no card to point at; Relations still lists it.
    const source = sourceTable && cardById.get(tableCardId(sourceTable));
    const target = targetTable && cardById.get(tableCardId(targetTable));
    if (!source || !target) continue;
    const references = value.references.columns;
    const pairs = value.columns.map((from, position) => ({ from, to: references?.[position] ?? "" }));
    edges.push(edge("database-key:" + i + ":" + tableName + "." + value.columns.join(","), source, target, resolvePairs(pairs, source, target, targetTable), foreignKey, {
      label: tableName + " (" + value.columns.join(", ") + ")",
      type: null,
    }));
  }

  return { cards, edges };
}
`;

export default writeSchemaDiagramLib;
