import { code } from "ts-poet";

/**
 * lib/schema-diagram.ts: maps what the protected Schemas and Relations endpoints already serve to
 * the Models diagram's cards and edges. A pure function of those responses: it reads no catalog,
 * no file and no database, so the diagram can never show more, or other, metadata than the List.
 *
 * An edge links columns only when the metadata pairs them and both cards have those columns;
 * otherwise it links the two cards and says the column mapping is unavailable. A verified edge is
 * drawn from the installed key alone (its columns and its table); an unverified one from the
 * schema's declaration.
 */
export const writeSchemaDiagramLib = () => code`
type Pair = { from: string; to: string };

const VERIFIED: SchemaMetadata.Provenance[] = ["match", "differs", "verified-only"];

const modelCardId = (model: string) => "model:" + model;
const tableCardId = (table: SchemaMetadata.TableMetadata) =>
  table.model !== null ? modelCardId(table.model) : "table:" + (table.schema ?? "") + "." + table.name;

// The database's value when the catalog confirmed it, the schema's otherwise.
const shown = <T,>(item: SchemaMetadata.Compared<T>): T => (item.verified ?? item.declared)!;

function tableCard(table: SchemaMetadata.TableMetadata, sharedNames: Set<string>): SchemaDiagram.Card {
  const primaryKey = new Set(table.primaryKey ? shown(table.primaryKey).columns : []);
  const foreignKey = new Set(table.foreignKeys.flatMap((key) => shown(key).columns));
  return {
    id: tableCardId(table),
    model: table.model,
    table: table.name,
    schema: table.schema,
    title: table.model ?? (sharedNames.has(table.name) && table.schema !== null ? table.schema + "." + table.name : table.name),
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
    schema: null,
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

/**
 * Whether the database compares column names case-insensitively: MySQL and SQLite do. PostgreSQL
 * doesn't ("TENANTID" and "tenantId" are different columns), and neither is assumed for a database
 * the metadata doesn't name.
 */
function foldsColumnCase(schemas: Schema.SchemasResponse): boolean {
  const verification = schemas.metadata.verification;
  const dialect = verification.status === "verified" ? verification.dialect : schemas.datasource?.provider;
  return dialect === "mysql" || dialect === "sqlite";
}

// The card's own spelling of a column, by the database's identifier rules, or null.
function columnOf(card: SchemaDiagram.Card, name: string, foldCase: boolean): string | null {
  const exact = card.columns.find((column) => column.name === name);
  if (exact) return exact.name;
  if (!foldCase) return null;
  const folded = card.columns.filter((column) => column.name.toLowerCase() === name.toLowerCase());
  return folded.length === 1 ? folded[0].name : null;
}

/**
 * The pairs drawn between the two cards, in key order, or [] when any end is unknown. A key that
 * names no referenced columns references the target's primary key, as SQL defines it.
 */
function resolvePairs(
  pairs: Pair[],
  source: SchemaDiagram.Card,
  target: SchemaDiagram.Card,
  targetTable: SchemaMetadata.TableMetadata | undefined,
  foldCase: boolean,
): Pair[] {
  if (pairs.length === 0) return [];
  const primaryKey = targetTable?.primaryKey ? shown(targetTable.primaryKey).columns : [];
  const resolved: Pair[] = [];
  for (const [i, pair] of pairs.entries()) {
    const to = pair.to || (primaryKey.length === pairs.length ? primaryKey[i] : "");
    const fromColumn = columnOf(source, pair.from, foldCase);
    const toColumn = to ? columnOf(target, to, foldCase) : null;
    if (!fromColumn || !toColumn) return [];
    resolved.push({ from: fromColumn, to: toColumn });
  }
  return resolved;
}

/** The key as the database has it, when the catalog confirmed one; a verified line is drawn from it alone. */
function installedKey(key: SchemaMetadata.Compared<SchemaMetadata.ForeignKey> | null): SchemaMetadata.ForeignKey | null {
  return key && VERIFIED.includes(key.status) ? key.verified : null;
}

// A key's referencing and referenced columns, paired by position ("" where the key names none).
const pairsOf = (key: SchemaMetadata.ForeignKey): Pair[] => key.columns.map((from, i) => ({ from, to: key.references.columns?.[i] ?? "" }));

function edge(
  id: string,
  source: SchemaDiagram.Card,
  target: SchemaDiagram.Card,
  pairs: Pair[],
  key: SchemaMetadata.Compared<SchemaMetadata.ForeignKey> | null,
  extra: { provenance: SchemaDiagram.Provenance; label: string; type: SchemaDiagram.Edge["type"] },
): SchemaDiagram.Edge {
  return {
    id,
    source: source.id,
    target: target.id,
    pairs,
    precision: pairs.length > 0 ? "columns" : "tables",
    provenance: extra.provenance,
    status: key?.status ?? null,
    differences: key?.differences ?? [],
    name: key ? (installedKey(key) ?? shown(key)).name : null,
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
  const foldCase = foldsColumnCase(schemas);
  const tables = schemas.metadata.tables;
  const tableOfModel = new Map(tables.filter((table) => table.model !== null).map((table) => [table.model!, table]));
  // Names more than one table has (in different schemas): those cards are labelled with their schema.
  const sharedNames = new Set(tables.map((table) => table.name).filter((name, i, names) => names.indexOf(name) !== i));

  const cards = [
    ...schemas.models.map((model) => {
      const table = tableOfModel.get(model.name);
      return table ? tableCard(table, sharedNames) : modelCard(model, modelNames);
    }),
    ...tables.filter((table) => table.model === null).map((table) => tableCard(table, sharedNames)),
  ];
  const cardById = new Map(cards.map((card) => [card.id, card]));
  const cardOfModel = (model: string) => cardById.get(modelCardId(model));
  // A table by schema and name. Without a schema on one side, only a name no other table has is taken:
  // never the first of several same-named tables.
  const tableNamed = (schema: string | null, name: string, candidates: SchemaMetadata.TableMetadata[] = tables) => {
    const named = candidates.filter((table) => table.name === name);
    const exact = named.filter((table) => table.schema === schema);
    if (exact.length === 1) return exact[0];
    return named.length === 1 && (schema === null || named[0].schema === null) ? named[0] : undefined;
  };
  const referencedTable = (key: SchemaMetadata.ForeignKey) => tableNamed(key.references.schema, key.references.table);

  const edges: SchemaDiagram.Edge[] = [];
  for (const relation of relations.relations) {
    const source = cardOfModel(relation.from);
    if (!source) continue;
    const id = "relation:" + relation.from + "." + relation.fromField;
    const extra = { label: relation.from + "." + relation.fromField, type: relation.type };

    // A verified line: the columns and the table of the key the database has, never the declared ones.
    const installed = installedKey(relation.foreignKey);
    const installedTable = installed && referencedTable(installed);
    const installedTarget = installedTable && cardById.get(tableCardId(installedTable));
    if (installed && installedTable && installedTarget) {
      const pairs = resolvePairs(pairsOf(installed), source, installedTarget, installedTable, foldCase);
      edges.push(edge(id, source, installedTarget, pairs, relation.foreignKey, { ...extra, provenance: "verified" }));
      continue;
    }

    // Otherwise the schema's declaration, which the database hasn't confirmed (or points at a table with no card).
    const target = cardOfModel(relation.to);
    if (!target) continue;
    const pairs = resolvePairs(relation.columnPairs, source, target, tableOfModel.get(relation.to), foldCase);
    edges.push(edge(id, source, target, pairs, relation.foreignKey, { ...extra, provenance: "unverified" }));
  }

  for (const [i, { model, schema, table: tableName, foreignKey }] of relations.databaseOnly.entries()) {
    const value = shown(foreignKey);
    const sourceTable = model !== null ? tableOfModel.get(model) : tableNamed(schema ?? null, tableName, tables.filter((table) => table.model === null));
    const targetTable = referencedTable(value);
    // A key into a table outside the panel's metadata has no card to point at; Relations still lists it.
    const source = sourceTable && cardById.get(tableCardId(sourceTable));
    const target = targetTable && cardById.get(tableCardId(targetTable));
    if (!source || !target) continue;
    edges.push(edge("database-key:" + i + ":" + source.title + "." + value.columns.join(","), source, target, resolvePairs(pairsOf(value), source, target, targetTable, foldCase), foreignKey, {
      provenance: "verified",
      label: source.title + " (" + value.columns.join(", ") + ")",
      type: null,
    }));
  }

  return { cards, edges };
}
`;

export default writeSchemaDiagramLib;
