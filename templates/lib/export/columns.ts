import { code } from "ts-poet";

// Written to lib/export/columns.ts: what an export can contain. Pure, no Node or ORM imports, so
// the export route, the CRUD table and the export dialog all derive the same columns from the same
// parsed schema (lib/parsed-schema.ts on the server, /api/schemas in the browser).
const writeExportColumns = () => code`
/**
 * The value type an export column is serialized as. It comes from the schema, never from the
 * values: a text column holding something that looks like a UUID or a number stays text.
 */
export type ExportValueType =
  | "string"
  | "uuid"
  | "enum"
  | "integer"
  | "bigint"
  | "float"
  | "decimal"
  | "boolean"
  | "datetime"
  | "json"
  | "bytes";

/** One column of an export, in the order the panel shows it. */
export interface ExportColumn {
  /** The stable field key: the record property it reads and the key JSON exports use. */
  key: string;
  /** The panel's column label, used as the CSV and XLSX header. */
  label: string;
  type: ExportValueType;
  /** Whether the panel's table shows it by default; "visible" exports contain only these. */
  visible: boolean;
}

/**
 * Something an export reads from. Today that is a model's table. A configured view supplies its own
 * source with the same shape: its projected columns (related fields included) with their keys,
 * labels, types and visibility, in the view's order. Everything downstream depends only on this.
 */
export interface ExportSource {
  name: string;
  /** Every column a user may export, in panel order. Restricted fields are never listed. */
  columns: ExportColumn[];
  /**
   * Fields that identify a record (its primary key, single or composite, else a unique field), so
   * batched reads can follow one total order. Empty when the schema names none.
   */
  uniqueKey: string[];
}

export interface ExportSchema {
  sources: Record<string, ExportSource>;
}

/** Which columns an export contains: those the table shows, or every authorized column. */
export type ExportColumnMode = "visible" | "all";

/**
 * Fields the panel never shows or exports, whatever is requested. Records are read with an explicit
 * column list built from ExportSource.columns, so these are never even fetched for an export.
 */
export const RESTRICTED_FIELDS: readonly string[] = ["passwordHash"];

/** How many columns the CRUD table shows; the rest are hidden but still exportable with "all". */
export const MAX_VISIBLE_COLUMNS = 8;

/** What the derivation needs to know about a field — a subset of both Schema.Field and PrismaSchema.PrismaField. */
export interface ExportFieldLike {
  name: string;
  type: string;
  isList: boolean;
  isId?: boolean;
  isUnique?: boolean;
  isRelation?: boolean;
  relationFields?: string[];
  pseudoEnumValues?: string[];
  attributes?: string[];
  rawLine?: string;
}

interface ExportSchemaLike {
  models: { name: string; fields: ExportFieldLike[] }[];
  enums: { name: string }[];
  relations?: { from: string; to: string; columnPairs?: { from: string; to: string }[] }[];
}

const PRISMA_TYPES: Record<string, ExportValueType> = {
  String: "string",
  Int: "integer",
  BigInt: "bigint",
  Float: "float",
  Decimal: "decimal",
  Boolean: "boolean",
  DateTime: "datetime",
  Json: "json",
  Bytes: "bytes",
};

// Raw SQL column types (as sql-parser.ts reports them for PostgreSQL, MySQL and SQLite), compared
// upper-cased with any "(...)" size/precision argument stripped. Anything else is exported as text.
const SQL_TYPES: Record<string, ExportValueType> = {};
for (const t of ["INT", "INTEGER", "SMALLINT", "MEDIUMINT", "TINYINT", "SERIAL", "SMALLSERIAL"]) SQL_TYPES[t] = "integer";
for (const t of ["BIGINT", "BIGSERIAL", "INT8"]) SQL_TYPES[t] = "bigint";
for (const t of ["FLOAT", "DOUBLE", "REAL", "FLOAT4", "FLOAT8"]) SQL_TYPES[t] = "float";
for (const t of ["DECIMAL", "NUMERIC", "MONEY"]) SQL_TYPES[t] = "decimal";
for (const t of ["BOOLEAN", "BOOL"]) SQL_TYPES[t] = "boolean";
// TIME/TIMETZ are times of day, not instants, so they stay text.
for (const t of ["DATETIME", "TIMESTAMP", "TIMESTAMPTZ", "DATE"]) SQL_TYPES[t] = "datetime";
for (const t of ["JSON", "JSONB"]) SQL_TYPES[t] = "json";
for (const t of ["BLOB", "BYTEA", "BINARY", "VARBINARY", "TINYBLOB", "MEDIUMBLOB", "LONGBLOB"]) SQL_TYPES[t] = "bytes";
SQL_TYPES.UUID = "uuid";

function baseSqlType(type: string): string {
  return type.replace(/\\(.*\\)/, "").trim().toUpperCase();
}

/**
 * Whether the field is a column of the model's records: Prisma scalar fields, and in pure-SQL
 * schemas every column (a foreign-key column is its own relation field). Prisma relation fields
 * hold other records and aren't part of a row.
 */
export function isRecordColumn(field: ExportFieldLike): boolean {
  if (field.isRelation && !(field.relationFields ?? []).includes(field.name)) return false;
  // Prisma Client never returns Unsupported(...) fields.
  return !field.type.startsWith("Unsupported(");
}

/** A Prisma String field holds UUIDs when it is a native UUID column or defaults to uuid(). */
function isPrismaUuidField(field: ExportFieldLike): boolean {
  if (field.type !== "String") return false;
  const line = field.rawLine ?? (field.attributes ?? []).join(" ");
  return /@db\\.Uuid\\b/.test(line) || /@default\\(\\s*uuid\\s*\\(/.test(line);
}

/**
 * The column's value type before foreign keys inherit a UUID type from the field they reference.
 * A list (Prisma scalar list or SQL array) is exported as an array of values, i.e. as JSON.
 */
function ownValueType(field: ExportFieldLike, enumNames: Set<string>): ExportValueType {
  if (field.isList) return "json";
  if ((field.pseudoEnumValues ?? []).length > 0 || enumNames.has(field.type)) return "enum";
  if (Object.prototype.hasOwnProperty.call(PRISMA_TYPES, field.type)) {
    return isPrismaUuidField(field) ? "uuid" : PRISMA_TYPES[field.type];
  }
  const base = baseSqlType(field.type);
  return Object.prototype.hasOwnProperty.call(SQL_TYPES, base) ? SQL_TYPES[base] : "string";
}

function listOf(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * Foreign-key columns, mapped to the column each one references: "Model.column" -> "Target.column".
 * Prisma names them on the relation field ("fields: [authorId], references: [id]"); pure SQL in the
 * column pairs the parser recorded.
 */
function foreignKeyTargets(schema: ExportSchemaLike): Map<string, string> {
  const targets = new Map<string, string>();
  for (const model of schema.models) {
    for (const field of model.fields) {
      if (!field.isRelation || !field.rawLine) continue;
      const fields = listOf(field.rawLine.match(/fields:\\s*\\[([^\\]]*)\\]/)?.[1]);
      const references = listOf(field.rawLine.match(/references:\\s*\\[([^\\]]*)\\]/)?.[1]);
      fields.forEach((local, i) => {
        if (references[i]) targets.set(model.name + "." + local, field.type + "." + references[i]);
      });
    }
  }
  for (const rel of schema.relations ?? []) {
    for (const pair of rel.columnPairs ?? []) targets.set(rel.from + "." + pair.from, rel.to + "." + pair.to);
  }
  return targets;
}

/**
 * Derives every model's export source from a parsed schema: its record columns in schema order
 * (the order records come back in, and the order the table shows), minus restricted fields; the
 * first MAX_VISIBLE_COLUMNS are visible. Labels are the field keys, as the table's headers are.
 * A foreign key referencing a UUID column is itself a UUID column.
 */
export function buildExportSchema(schema: ExportSchemaLike): ExportSchema {
  const enumNames = new Set(schema.enums.map((e) => e.name));
  const ownTypes = new Map<string, ExportValueType>();
  for (const model of schema.models) {
    for (const field of model.fields) {
      if (isRecordColumn(field)) ownTypes.set(model.name + "." + field.name, ownValueType(field, enumNames));
    }
  }

  const fkTargets = foreignKeyTargets(schema);
  const typeOf = (model: string, field: string): ExportValueType => {
    const own = ownTypes.get(model + "." + field)!;
    if (own !== "string") return own;
    // Follow the reference (a chain of keys at most as long as the number of columns).
    let current = model + "." + field;
    for (let hops = 0; hops < ownTypes.size && fkTargets.has(current); hops++) {
      current = fkTargets.get(current)!;
      if (ownTypes.get(current) === "uuid") return "uuid";
    }
    return own;
  };

  const sources: Record<string, ExportSource> = {};
  for (const model of schema.models) {
    const columns = model.fields
      .filter((field) => isRecordColumn(field) && !RESTRICTED_FIELDS.includes(field.name))
      .map((field, index): ExportColumn => ({
        key: field.name,
        label: field.name,
        type: typeOf(model.name, field.name),
        visible: index < MAX_VISIBLE_COLUMNS,
      }));
    const keyable = model.fields.filter((field) => isRecordColumn(field) && !field.isList && !RESTRICTED_FIELDS.includes(field.name));
    const ids = keyable.filter((field) => field.isId);
    const unique = keyable.find((field) => field.isUnique);
    const uniqueKey = ids.length > 0 ? ids.map((field) => field.name) : unique ? [unique.name] : [];
    sources[model.name] = { name: model.name, columns, uniqueKey };
  }
  return { sources };
}

/** A source by exact name or case-insensitively (route segments may be lower-cased). */
export function findExportSource(schema: ExportSchema, name: string): ExportSource | null {
  if (Object.prototype.hasOwnProperty.call(schema.sources, name)) return schema.sources[name];
  const match = Object.keys(schema.sources).find((s) => s.toLowerCase() === name.toLowerCase());
  return match ? schema.sources[match] : null;
}

/** The columns an export with 'mode' contains, in panel order. */
export function selectExportColumns(source: ExportSource, mode: ExportColumnMode): ExportColumn[] {
  return mode === "all" ? source.columns : source.columns.filter((column) => column.visible);
}
`;

export default writeExportColumns;
