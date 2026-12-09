import { code, imp } from "ts-poet";

const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const schemaMetadata = imp("schemaMetadata@@/lib/parsed-schema");

/**
 * lib/schema-metadata.ts: joins each relation with the foreign key behind it, for the Relations
 * routes (REST and tRPC). Everything is read from the generated lib/parsed-schema.ts; nothing here
 * queries the database.
 */
export const writeSchemaMetadataLib = () => code`
type ComparedKey = SchemaMetadata.Compared<SchemaMetadata.ForeignKey>;

const shown = (key: ComparedKey) => (key.declared ?? key.verified)!;
const columnsKey = (columns: string[]) => columns.map((column) => column.toLowerCase()).join(",");

function tableOf(model: string): SchemaMetadata.TableMetadata | undefined {
  return ${schemaMetadata}.tables.find((table) => table.model === model);
}

// The database columns of a relation: a SQL key's own columns, or the columns of the Prisma fields
// the relation names in fields: [...].
function relationColumns(relation: PrismaSchema.PrismaRelation): string[] {
  if (relation.columnPairs?.length) return relation.columnPairs.map((pair) => pair.from);
  const field = ${parsedSchema}.models.find((model) => model.name === relation.from)?.fields.find((f) => f.name === relation.fromField);
  const fields = field?.relationFields?.length ? field.relationFields : [relation.fromField];
  const table = tableOf(relation.from);
  return fields.map((name) => {
    const column = table?.columns.find((c) => (c.declared ?? c.verified)?.field === name);
    return (column?.declared ?? column?.verified)?.name ?? name;
  });
}

function foreignKeyOf(relation: PrismaSchema.PrismaRelation): ComparedKey | null {
  const columns = columnsKey(relationColumns(relation));
  return tableOf(relation.from)?.foreignKeys.find((key) => columnsKey(shown(key).columns) === columns) ?? null;
}

function columnPairs(relation: PrismaSchema.PrismaRelation, key: ComparedKey | null): { from: string; to: string }[] {
  if (relation.columnPairs?.length) return relation.columnPairs;
  if (!key) return [];
  const value = shown(key);
  const references = value.references.columns ?? key.verified?.references.columns ?? [];
  return value.columns.map((from, i) => ({ from, to: references[i] ?? "" }));
}

export function relationsData(): Relations.RelationsData {
  const claimed = new Set<ComparedKey>();
  const relations = ${parsedSchema}.relations.map((relation) => {
    const foreignKey = foreignKeyOf(relation);
    if (foreignKey) claimed.add(foreignKey);
    return { from: relation.from, fromField: relation.fromField, to: relation.to, type: relation.type, columnPairs: columnPairs(relation, foreignKey), foreignKey };
  });
  const databaseOnly = ${schemaMetadata}.tables.flatMap((table) =>
    table.foreignKeys
      .filter((key) => !claimed.has(key) && key.status === "verified-only")
      .map((foreignKey) => ({ schema: table.schema, table: table.name, model: table.model, foreignKey })),
  );
  return { relations, databaseOnly, verification: ${schemaMetadata}.verification };
}
`;

export default writeSchemaMetadataLib;
