import { code } from "ts-poet";

// Written to lib/import/metadata.ts: what Data Import may write to each model, derived from the
// parsed schema. lib/import/import-schema.ts runs it once per server process on
// lib/parsed-schema.ts, the same way lib/crud/filter-schema.ts does for filters.
const writeImportMetadata = () => code`
/**
 * Data Import's view of the schema: for every model, whether records can be imported into it, the
 * columns an import may write and how each value must look, the primary key the database
 * generates (never mapped), the columns an import can't write, the unique constraints duplicates
 * are checked against, and the related records a foreign key can be looked up by.
 *
 * Pure, no Node or ORM imports. It understands both Prisma schemas and pure-SQL schemas, as
 * prisma-parser.ts and sql-parser.ts report them.
 */

/** How an imported value is parsed and checked for a column. */
export type ImportValueKind =
  | "string"
  | "uuid"
  | "int"
  | "bigint"
  | "float"
  | "decimal"
  | "boolean"
  | "datetime"
  | "json"
  | "enum";

/** A foreign-key column, and how an import can name the related record it points to. */
export interface ImportRelation {
  /** The referenced model. */
  target: string;
  /** The referenced column the foreign key stores (usually the target's primary key). */
  targetField: string;
  /** Other unique columns of the target a row can name the related record by instead (e.g. email). */
  lookupFields: string[];
}

/** A column an import may write. */
export interface ImportField {
  name: string;
  /** How the panel shows the column; mapping suggestions also match it. */
  label: string;
  kind: ImportValueKind;
  /** Accepted values of an enum column. */
  enumValues?: string[];
  /** Whether the column takes null (an explicit JSON null is only written to these). */
  nullable: boolean;
  /** Whether the database fills the column when an import leaves it out. */
  hasDefault: boolean;
  /** Whether a row must give a value: not nullable and no default. */
  required: boolean;
  relation?: ImportRelation;
}

/** A column of the table that an import never writes, and why. */
export interface SkippedColumn {
  name: string;
  label: string;
  reason: string;
}

export interface ModelImportConfig {
  /** Whether records can be imported into this model at all. */
  importable: boolean;
  /** Why not, when it isn't. */
  reason?: string;
  /** The primary-key columns. The normal create flow generates them, so a mapping never targets one. */
  primaryKey: string[];
  /** Columns an import may write, in schema order. */
  fields: ImportField[];
  /** Columns an import never writes (primary key, timestamps the database keeps, unsupported types). */
  skipped: SkippedColumn[];
  /**
   * Unique constraints over writable columns, single and composite. Imported rows are checked
   * against each: within the file and against existing records.
   */
  uniqueSets: string[][];
}

export interface ImportSchema {
  /** The datasource provider (postgresql, mysql, sqlite, ...). */
  provider: string;
  models: Record<string, ModelImportConfig>;
}

/** What the metadata needs to know about a field — a subset of PrismaSchema.PrismaField. */
export interface ImportFieldLike {
  name: string;
  type: string;
  isRequired: boolean;
  isList: boolean;
  isId: boolean;
  isUnique: boolean;
  hasDefault: boolean;
  defaultValue?: string;
  isRelation: boolean;
  relationFields?: string[];
  attributes: string[];
  pseudoEnumValues?: string[];
  rawLine?: string;
}

interface ImportSchemaLike {
  models: { name: string; fields: ImportFieldLike[]; indexes: string[] }[];
  enums: { name: string; values: string[] }[];
  relations?: { from: string; fromField: string; to: string; columnPairs?: { from: string; to: string }[] }[];
  datasource: { provider: string } | null;
}

const PRISMA_KINDS: Record<string, ImportValueKind> = {
  String: "string",
  Int: "int",
  BigInt: "bigint",
  Float: "float",
  Decimal: "decimal",
  Boolean: "boolean",
  DateTime: "datetime",
  Json: "json",
};

// Raw SQL column types (as sql-parser.ts reports them), compared upper-cased without "(...)".
const SQL_KINDS: Record<string, ImportValueKind> = {};
for (const t of ["TEXT", "VARCHAR", "CHAR", "CHARACTER", "NVARCHAR", "NCHAR", "CLOB", "CITEXT", "TINYTEXT", "MEDIUMTEXT", "LONGTEXT", "TIME", "TIMETZ"]) SQL_KINDS[t] = "string";
SQL_KINDS.UUID = "uuid";
for (const t of ["INT", "INTEGER", "SMALLINT", "MEDIUMINT", "TINYINT", "SERIAL", "SMALLSERIAL", "INT2", "INT4"]) SQL_KINDS[t] = "int";
for (const t of ["BIGINT", "BIGSERIAL", "INT8"]) SQL_KINDS[t] = "bigint";
for (const t of ["FLOAT", "DOUBLE", "REAL", "FLOAT4", "FLOAT8"]) SQL_KINDS[t] = "float";
for (const t of ["DECIMAL", "NUMERIC", "MONEY"]) SQL_KINDS[t] = "decimal";
for (const t of ["BOOLEAN", "BOOL"]) SQL_KINDS[t] = "boolean";
for (const t of ["DATETIME", "TIMESTAMP", "TIMESTAMPTZ", "DATE"]) SQL_KINDS[t] = "datetime";
for (const t of ["JSON", "JSONB"]) SQL_KINDS[t] = "json";

function baseSqlType(type: string): string {
  return type.replace(/\\(.*\\)/, "").replace(/\\s+PRECISION$/i, "").trim().toUpperCase();
}

/** "createdAt" -> "Created at", "seller_id" -> "Seller id": how the panel names a column. */
export function columnLabel(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\\-\\s]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A Prisma relation field (\`seller User @relation(...)\`): not a column, it writes through its FK. */
function isPrismaRelationField(field: ImportFieldLike, modelNames: Set<string>): boolean {
  return field.isRelation && modelNames.has(field.type) && !(field.relationFields ?? []).includes(field.name);
}

function isUuidField(field: ImportFieldLike): boolean {
  if (baseSqlType(field.type) === "UUID") return true;
  if (field.attributes.some((a) => a === "@db.Uuid")) return true;
  return /^uuid\\(/.test(field.defaultValue ?? "");
}

/** The primary key's columns: \`@id\` / PRIMARY KEY fields, or a Prisma \`@@id([...])\`. */
function primaryKeyOf(model: ImportSchemaLike["models"][number]): string[] {
  const ids = model.fields.filter((f) => f.isId).map((f) => f.name);
  if (ids.length > 0) return ids;
  for (const index of model.indexes) {
    const composite = index.match(/^@@id\\(\\s*(?:fields:\\s*)?\\[([^\\]]*)\\]/);
    if (composite) return identList(composite[1]);
  }
  return [];
}

function identList(raw: string): string[] {
  return raw
    .split(",")
    .map((v) => v.trim().replace(/\\(.*$/, "").replace(/^[\`"[]|[\`"\\]]$/g, ""))
    .filter(Boolean);
}

/**
 * Whether the database (or Prisma Client) fills a primary-key column on create: a default
 * (autoincrement(), uuid(), cuid(), now(), a SQL DEFAULT), an auto-increment/identity/serial
 * column, or SQLite's INTEGER PRIMARY KEY, which aliases the rowid.
 */
function isGeneratedKey(field: ImportFieldLike, singleKey: boolean, provider: string): boolean {
  if (field.hasDefault) return true;
  if (field.attributes.includes("@auto-increment")) return true;
  if (/SERIAL$/.test(baseSqlType(field.type))) return true;
  return provider === "sqlite" && singleKey && baseSqlType(field.type) === "INTEGER";
}

/** Single and composite unique constraints, by column names. */
function uniqueSetsOf(model: ImportSchemaLike["models"][number]): string[][] {
  const sets: string[][] = model.fields.filter((f) => f.isUnique && !f.isId).map((f) => [f.name]);
  for (const index of model.indexes) {
    const prisma = index.match(/^@@unique\\(\\s*(?:fields:\\s*)?\\[([^\\]]*)\\]/);
    const sql = index.match(/^(?:CONSTRAINT\\s+\\S+\\s+)?UNIQUE\\s*(?:KEY\\s+\\S+\\s*)?\\(([^)]*)\\)/i);
    const columns = prisma ? identList(prisma[1]) : sql ? identList(sql[1]) : null;
    if (columns && columns.length > 0 && !sets.some((s) => s.join("\\u0000") === columns.join("\\u0000"))) sets.push(columns);
  }
  return sets;
}

/**
 * The single-column foreign keys of a model: FK column -> referenced model and column. Prisma
 * names them on the relation field (\`@relation(fields: [sellerId], references: [id])\`); pure SQL
 * records the exact column pairs in the parsed relations.
 */
function foreignKeysOf(
  model: ImportSchemaLike["models"][number],
  schema: ImportSchemaLike,
  modelNames: Set<string>,
): Map<string, { target: string; targetField: string }> {
  const keys = new Map<string, { target: string; targetField: string }>();
  for (const field of model.fields) {
    if (!isPrismaRelationField(field, modelNames) || field.isList) continue;
    const local = field.relationFields ?? [];
    const references = (field.rawLine ?? "").match(/references:\\s*\\[([^\\]]*)\\]/);
    const targetFields = references ? identList(references[1]) : [];
    if (local.length === 1 && targetFields.length === 1) keys.set(local[0], { target: field.type, targetField: targetFields[0] });
  }
  for (const rel of schema.relations ?? []) {
    const pairs = rel.columnPairs ?? [];
    if (rel.from === model.name && pairs.length === 1 && modelNames.has(rel.to)) {
      keys.set(pairs[0].from, { target: rel.to, targetField: pairs[0].to });
    }
  }
  return keys;
}

function valueKind(field: ImportFieldLike, enumNames: Set<string>): ImportValueKind | null {
  if (field.pseudoEnumValues && field.pseudoEnumValues.length > 0) return "enum";
  if (enumNames.has(field.type)) return "enum";
  if (isUuidField(field)) return "uuid";
  if (Object.prototype.hasOwnProperty.call(PRISMA_KINDS, field.type)) return PRISMA_KINDS[field.type];
  const base = baseSqlType(field.type);
  return Object.prototype.hasOwnProperty.call(SQL_KINDS, base) ? SQL_KINDS[base] : null;
}

/**
 * Timestamps the database or Prisma Client keeps: \`@updatedAt\`, and createdAt/updatedAt with a
 * default (the create form never offers those either, see lib/crud/build-form-schema.ts). One
 * without a default is an ordinary column an import must fill.
 */
function isManagedTimestamp(field: ImportFieldLike): boolean {
  if (field.attributes.includes("@updatedAt")) return true;
  return ["createdAt", "updatedAt"].includes(field.name) && field.hasDefault;
}

/**
 * Whether leaving out a column an import can't write makes every create fail: it is required and
 * has no default. Prisma scalar lists are the exception, as Prisma creates their columns nullable.
 */
function blocksCreate(field: ImportFieldLike, enumNames: Set<string>): boolean {
  if (!field.isRequired || field.hasDefault) return false;
  const prismaList = field.isList && (Object.prototype.hasOwnProperty.call(PRISMA_KINDS, field.type) || enumNames.has(field.type));
  return !prismaList;
}

/**
 * Derives every model's import metadata from a parsed schema. \`unavailable\` turns Data Import
 * off for every model with that reason (the import ledger can't be kept next to this schema).
 */
export function buildImportSchema(schema: ImportSchemaLike, unavailable: string | null = null): ImportSchema {
  const provider = schema.datasource?.provider ?? "unknown";
  const enumNames = new Set(schema.enums.map((e) => e.name));
  const modelNames = new Set(schema.models.map((m) => m.name));
  const modelsByName = new Map(schema.models.map((m) => [m.name, m]));

  const enumValuesOf = (field: ImportFieldLike) =>
    field.pseudoEnumValues && field.pseudoEnumValues.length > 0
      ? field.pseudoEnumValues
      : schema.enums.find((e) => e.name === field.type)?.values ?? [];

  // Columns that identify one record of a model, which a foreign key can be looked up by.
  const lookupFieldsOf = (target: string, targetField: string): string[] => {
    const model = modelsByName.get(target);
    if (!model) return [];
    return model.fields
      .filter((f) => f.isUnique && !f.isId && !f.isList && f.name !== targetField)
      .filter((f) => !isPrismaRelationField(f, modelNames) && valueKind(f, enumNames) !== null && valueKind(f, enumNames) !== "json")
      .map((f) => f.name);
  };

  const models: Record<string, ModelImportConfig> = {};
  for (const model of schema.models) {
    const primaryKey = primaryKeyOf(model);
    const foreignKeys = foreignKeysOf(model, schema, modelNames);
    const fields: ImportField[] = [];
    const skipped: SkippedColumn[] = [];
    // Required columns an import can't write, which make the model impossible to import into.
    const blocking: string[] = [];

    for (const field of model.fields) {
      // Back-relations and Prisma relation fields aren't columns of this table.
      if (isPrismaRelationField(field, modelNames)) continue;
      const label = columnLabel(field.name);

      if (primaryKey.includes(field.name)) {
        skipped.push({ name: field.name, label, reason: "Primary key: generated when the record is created" });
        continue;
      }
      if (isManagedTimestamp(field)) {
        skipped.push({ name: field.name, label, reason: "Set automatically when the record is saved" });
        continue;
      }
      if (field.isList) {
        skipped.push({ name: field.name, label, reason: "List columns can't be imported" });
        if (blocksCreate(field, enumNames)) blocking.push(field.name);
        continue;
      }

      const foreignKey = foreignKeys.get(field.name);
      let kind = valueKind(field, enumNames);
      // A foreign key holds the referenced column's values, so it takes that column's format
      // (a String FK to a uuid() primary key only accepts full UUIDs).
      const referenced = foreignKey && modelsByName.get(foreignKey.target)?.fields.find((f) => f.name === foreignKey.targetField);
      if (kind === "string" && referenced && valueKind(referenced, enumNames) === "uuid") kind = "uuid";
      if (!kind) {
        skipped.push({ name: field.name, label, reason: \`Unsupported column type \${field.type}\` });
        if (blocksCreate(field, enumNames)) blocking.push(field.name);
        continue;
      }

      fields.push({
        name: field.name,
        label,
        kind,
        ...(kind === "enum" ? { enumValues: enumValuesOf(field) } : {}),
        nullable: !field.isRequired,
        hasDefault: field.hasDefault,
        required: field.isRequired && !field.hasDefault,
        ...(foreignKey
          ? { relation: { ...foreignKey, lookupFields: lookupFieldsOf(foreignKey.target, foreignKey.targetField) } }
          : {}),
      });
    }

    const keyFields = primaryKey.map((name) => model.fields.find((f) => f.name === name)).filter((f): f is ImportFieldLike => !!f);
    const ungenerated = keyFields.filter((f) => !isGeneratedKey(f, primaryKey.length === 1, provider));

    let reason: string | undefined;
    if (unavailable) {
      reason = unavailable;
    } else if (ungenerated.length > 0) {
      reason = \`The primary key (\${ungenerated.map((f) => f.name).join(", ")}) isn't generated by the database, and imports never set it\`;
    } else if (blocking.length > 0) {
      reason = \`The required column \${blocking.join(", ")} can't be imported\`;
    }

    const writable = new Set(fields.map((f) => f.name));
    models[model.name] = {
      importable: reason === undefined,
      ...(reason ? { reason } : {}),
      primaryKey,
      fields,
      skipped,
      uniqueSets: uniqueSetsOf(model).filter((set) => set.every((name) => writable.has(name))),
    };
  }

  return { provider, models };
}

/** A model's config, by exact name or case-insensitively (route segments may be lower-cased). */
export function findImportModel(schema: ImportSchema, model: string): { name: string; config: ModelImportConfig } | null {
  if (Object.prototype.hasOwnProperty.call(schema.models, model)) return { name: model, config: schema.models[model] };
  const name = Object.keys(schema.models).find((m) => m.toLowerCase() === model.toLowerCase());
  return name ? { name, config: schema.models[name] } : null;
}
`;

export default writeImportMetadata;
