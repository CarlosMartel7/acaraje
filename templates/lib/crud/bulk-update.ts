import { code, imp } from "ts-poet";

const buildImportSchema = imp("buildImportSchema@@/lib/import/metadata");
const columnLabel = imp("columnLabel@@/lib/import/metadata");
const ImportField = imp("t:ImportField@@/lib/import/metadata");
const readValue = imp("readValue@@/lib/import/values");
const parseIsoDate = imp("parseIsoDate@@/lib/import/values");
const valueKey = imp("valueKey@@/lib/import/values");
const isAuditField = imp("isAuditField@@/lib/crud/duplication");
const isCredentialField = imp("isCredentialField@@/lib/crud/duplication");
const modelFieldMappings = imp("modelFieldMappings@@/lib/crud/field-mappings");
const normalizeHexColor = imp("normalizeHexColor@@/lib/crud/field-values");
const parseRecordId = imp("parseRecordId@@/lib/crud/record-ids");

// Written to lib/crud/bulk-update.ts. Pure, no Node or ORM imports, so the bulk handlers (REST and
// tRPC, Prisma and Kysely) and the table's Bulk Update panel share one policy.
const writeBulkUpdate = () => code`
/**
 * Bulk Update rules: which records a bulk change can address, which of their fields it may
 * write, how a shared value is read and checked, and when a record already holds it. Everything
 * here is derived from the parsed schema (lib/parsed-schema.ts on the server, /api/schemas in the
 * browser), for Prisma and pure-SQL schemas alike. Value formats follow Data Import's reader
 * (lib/import/values.ts), so the panel accepts the same values in both places.
 */

/** How a bulk value is read and compared. "date" is a date-only column (SQL DATE, Prisma @db.Date). */
export type BulkValueKind = "string" | "uuid" | "int" | "bigint" | "float" | "decimal" | "boolean" | "datetime" | "date" | "enum";

/** A field a bulk change may write. */
export interface BulkField {
  name: string;
  label: string;
  kind: BulkValueKind;
  /** Accepted values of an enum field. */
  enumValues?: string[];
  /** Whether the field accepts NULL, so a bulk change may clear it. */
  nullable: boolean;
  /** No two records may share a non-null value (a single-column unique constraint). */
  unique: boolean;
  /** A color picker writes the field (FIELDS.config.mappings): values are "#rrggbb". */
  color?: boolean;
}

/** A column a bulk change never writes, and why. */
export interface BulkExcludedField {
  name: string;
  label: string;
  reason: string;
}

/** How records are identified: the single "id" column the record pages use, and its type. */
export type BulkIdKind = "string" | "int" | "bigint";

export type ModelBulkConfig =
  | { available: true; model: string; idKind: BulkIdKind; fields: BulkField[]; excluded: BulkExcludedField[] }
  | { available: false; model: string; reason: string; fields: BulkField[]; excluded: BulkExcludedField[] };

export interface BulkSchema {
  provider: string;
  models: Record<string, ModelBulkConfig>;
}

/** What the rules need from a field: a subset of Schema.Field and PrismaSchema.PrismaField. */
export interface BulkFieldLike {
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

export interface BulkSchemaLike {
  models: { name: string; fields: BulkFieldLike[]; indexes: string[] }[];
  enums: { name: string; values: string[] }[];
  relations?: { from: string; fromField: string; to: string; columnPairs?: { from: string; to: string }[] }[];
  datasource: { provider: string } | null;
}

/** The column the record pages and the single edit identify a record by. */
export const BULK_ID_FIELD = "id";

const TIMESTAMP_NAMES = new Set(["createdat", "updatedat", "created_at", "updated_at"]);

function baseSqlType(type: string): string {
  return type.replace(/\\(.*\\)/, "").replace(/\\s+PRECISION$/i, "").trim().toUpperCase();
}

/** A date-only column: SQL DATE, or a Prisma DateTime stored as @db.Date. */
export function isDateOnlyField(field: { type: string; attributes: string[] }): boolean {
  return baseSqlType(field.type) === "DATE" || field.attributes.some((a) => a === "@db.Date");
}

/** A column the database writes itself, on every write: computed and identity columns, sequences, @updatedAt. */
function isDatabaseWritten(field: BulkFieldLike): boolean {
  if (field.attributes.some((a) => a === "@updatedAt" || a === "@auto-increment")) return true;
  if (/SERIAL$/.test(baseSqlType(field.type))) return true;
  if (field.rawLine && /\\bGENERATED\\b|\\bAS\\s*\\(/i.test(field.rawLine)) return true;
  return /^autoincrement\\(/.test((field.defaultValue ?? "").trim());
}

/** A Prisma relation field, or a pure-SQL foreign-key column. */
function isRelationColumn(field: BulkFieldLike): boolean {
  return field.isRelation;
}

/** Single-column unique constraints declared at model/table level (Prisma @@unique([a]), SQL UNIQUE (a)). */
function singleUniqueColumns(model: BulkSchemaLike["models"][number]): Set<string> {
  const columns = new Set<string>();
  for (const index of model.indexes) {
    const prisma = index.match(/^@@unique\\(\\s*(?:fields:\\s*)?\\[([^\\],]*)\\]/);
    const sql = index.match(/^(?:CONSTRAINT\\s+\\S+\\s+)?UNIQUE\\s*(?:(?:KEY|INDEX)\\s+\\S+\\s*)?\\(([^),]*)\\)/i);
    const column = (prisma?.[1] ?? sql?.[1])?.trim().replace(/\\(.*$/, "").replace(/^[\`"[]|[\`"\\]]$/g, "");
    if (column) columns.add(column);
  }
  return columns;
}

function idKindOf(field: ${ImportField} | undefined, schemaField: BulkFieldLike): BulkIdKind | null {
  if (schemaField.type === "Int") return "int";
  if (schemaField.type === "BigInt") return "bigint";
  const base = baseSqlType(schemaField.type);
  if (["BIGINT", "BIGSERIAL", "INT8"].includes(base)) return "bigint";
  if (["INT", "INTEGER", "SMALLINT", "MEDIUMINT", "TINYINT", "SERIAL", "SMALLSERIAL", "INT2", "INT4"].includes(base)) return "int";
  if (schemaField.type === "String" || ["TEXT", "VARCHAR", "CHAR", "CHARACTER", "NVARCHAR", "NCHAR", "CITEXT", "UUID"].includes(base)) return "string";
  return field && (field.kind === "string" || field.kind === "uuid") ? "string" : null;
}

/**
 * Derives every model's Bulk Update metadata from a parsed schema: whether its records can be
 * addressed, by which id, and which fields a bulk change may write. Writable scalar and enum
 * fields are offered; the record's keys, relationships and foreign keys, values the database
 * writes itself, timestamps it keeps, audit fields, credentials, file fields and unsupported types
 * are not.
 */
export function buildBulkSchema(schema: BulkSchemaLike): BulkSchema {
  // Data Import already reads every column's value kind, nullability and foreign key the same way
  // for both parsers; Bulk Update narrows its writable columns.
  const imported = ${buildImportSchema}(schema);
  const models: Record<string, ModelBulkConfig> = {};

  for (const model of schema.models) {
    const importFields = new Map((imported.models[model.name]?.fields ?? []).map((f) => [f.name, f]));
    const uniques = singleUniqueColumns(model);
    const mappings = ${modelFieldMappings}(model.name);
    const fields: BulkField[] = [];
    const excluded: BulkExcludedField[] = [];
    const keyFields = model.fields.filter((f) => f.isId);

    for (const field of model.fields) {
      // A Prisma relation field or back-relation is not a column of this table; its FK column is.
      if (field.isRelation && !(field.relationFields ?? []).includes(field.name)) continue;
      const label = ${columnLabel}(field.name);
      const exclude = (reason: string) => excluded.push({ name: field.name, label, reason });
      const importField = importFields.get(field.name);

      if (field.name === BULK_ID_FIELD) exclude("The record's id");
      else if (field.isId) exclude("Part of the primary key");
      else if (isRelationColumn(field) || importField?.relation) exclude("Relationships and foreign keys are changed one record at a time");
      else if (field.isList) exclude("List columns can't be changed in bulk");
      else if (isDatabaseWritten(field)) exclude("Written by the database");
      else if (TIMESTAMP_NAMES.has(field.name.toLowerCase())) exclude("Set automatically when the record is saved");
      else if (${isAuditField}(field)) exclude("Audit fields describe who changed a record");
      else if (${isCredentialField}(field)) exclude("Credentials are changed one record at a time");
      else if (mappings[field.name]?.kind === "file") exclude("File fields are changed one record at a time");
      else if (!importField || importField.kind === "json") exclude("Unsupported column type " + field.type);
      else {
        const kind: BulkValueKind = importField.kind === "datetime" && isDateOnlyField(field) ? "date" : importField.kind as BulkValueKind;
        fields.push({
          name: field.name,
          label,
          kind,
          ...(importField.enumValues ? { enumValues: importField.enumValues } : {}),
          nullable: !field.isRequired,
          unique: field.isUnique || uniques.has(field.name),
          ...(mappings[field.name]?.kind === "color" ? { color: true } : {}),
        });
      }
    }

    const idField = model.fields.find((f) => f.name === BULK_ID_FIELD);
    const idKind = idField ? idKindOf(importFields.get(idField.name), idField) : null;
    let reason: string | null = null;
    if (!idField) reason = model.name + " has no id column, which the panel identifies records by";
    else if (!(idField.isUnique || (idField.isId && keyFields.length === 1)) || idField.isList) {
      reason = model.name + "'s id column doesn't identify one record on its own";
    } else if (!idKind) reason = model.name + "'s id column has a type the panel can't address records by";
    else if (fields.length === 0) reason = "None of " + model.name + "'s fields can be changed in bulk";

    models[model.name] = reason || !idKind
      ? { available: false, model: model.name, reason: reason ?? "", fields, excluded }
      : { available: true, model: model.name, idKind, fields, excluded };
  }

  return { provider: imported.provider, models };
}

/** A model's config, by exact name or case-insensitively (route segments may be lower-cased). */
export function findBulkModel(schema: BulkSchema, model: string): ModelBulkConfig | null {
  if (Object.prototype.hasOwnProperty.call(schema.models, model)) return schema.models[model];
  const name = Object.keys(schema.models).find((m) => m.toLowerCase() === model.toLowerCase());
  return name ? schema.models[name] : null;
}

/** How many distinct records one attempt may change, unless the project sets another limit. */
export const DEFAULT_BULK_UPDATE_LIMIT = 100;

/**
 * The server's limit on the records one attempt may change, from the ACARAJE_BULK_UPDATE_MAX_RECORDS
 * setting the server passes in (this module also runs in the browser, so it never reads the
 * environment itself): 100 when unset. A value that isn't a positive whole number is a
 * configuration mistake, reported instead of silently replaced.
 */
export function readBulkUpdateLimit(setting: string | undefined): number {
  const raw = setting?.trim();
  if (!raw) return DEFAULT_BULK_UPDATE_LIMIT;
  if (!/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error('ACARAJE_BULK_UPDATE_MAX_RECORDS must be a positive whole number, got "' + raw + '"');
  }
  return Number(raw);
}

/** Why a target can't be changed as it stands: too many records (selected, or matching a filter) for one attempt. */
export function bulkLimitProblem(count: number, limit: number, target: "selected" | "filter" = "filter"): string | null {
  if (count <= limit) return null;
  const many = count.toLocaleString("en-US") + (target === "selected" ? " records are selected" : " records match");
  return many + ", but one update can change at most " + limit.toLocaleString("en-US") +
    (target === "selected" ? ". Deselect records." : ". Narrow the filter.");
}

/**
 * One field of a bulk change, as the panel sends it:
 * - "set" stores 'value' (an empty string is a value);
 * - "clear" stores NULL, for a nullable field;
 * - "today" stores the attempt's Current date, for a date-only field.
 * A field that isn't listed is left unchanged.
 */
export type BulkAssignment =
  | { field: string; action: "set"; value: unknown }
  | { field: string; action: "clear" }
  | { field: string; action: "today" };

/** One field a bulk change writes, with the value every targeted record gets (null clears it). */
export interface BulkChange {
  field: BulkField;
  value: unknown;
  action: BulkAssignment["action"];
}

/** A problem with the shared values: names the field, when it is about one, and the record, for a record's own value. */
export interface BulkFieldIssue {
  field?: string;
  /** The record whose override (see parseBulkOverrides) the problem is about. */
  id?: string;
  message: string;
}

export type BulkPatchResult = { ok: true; changes: BulkChange[] } | { ok: false; issues: BulkFieldIssue[] };

const DATE_ONLY = /^(\\d{4})-(\\d{2})-(\\d{2})$/;

/** A calendar date "YYYY-MM-DD" that exists (2024-02-30 doesn't), or null. */
export function parseDateOnly(text: string): string | null {
  const m = text.trim().match(DATE_ONLY);
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.getUTCFullYear() === Number(m[1]) && date.getUTCMonth() === Number(m[2]) - 1 && date.getUTCDate() === Number(m[3])
    ? m[1] + "-" + m[2] + "-" + m[3]
    : null;
}

/**
 * The calendar date it is at 'now' in 'timeZone' (an IANA name such as "America/Sao_Paulo", as the
 * browser reports it), as "YYYY-MM-DD"; null for a time zone the server doesn't know. Current date
 * is resolved once per attempt with the updater's own time zone, never the server's.
 */
export function resolveBulkToday(timeZone: string, now: Date = new Date()): string | null {
  if (typeof timeZone !== "string" || timeZone.trim() === "") return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return parseDateOnly(part("year") + "-" + part("month") + "-" + part("day"));
  } catch {
    return null;
  }
}

/** The ImportField Data Import's reader checks a bulk value against (dates are read separately). */
function asImportField(field: BulkField): ${ImportField} {
  return {
    name: field.name,
    label: field.label,
    kind: field.kind === "date" ? "datetime" : field.kind,
    ...(field.enumValues ? { enumValues: field.enumValues } : {}),
    nullable: field.nullable,
    hasDefault: false,
    required: !field.nullable,
  };
}

/** Reads one "set" value for a field: its canonical form, or why it was refused. */
export function readBulkValue(field: BulkField, raw: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (raw === null || raw === undefined) return { ok: false, error: "Choose a value, or clear the field" };
  if (field.color) {
    const color = typeof raw === "string" ? ${normalizeHexColor}(raw) : null;
    return color ? { ok: true, value: color } : { ok: false, error: "Write the color as #RRGGBB" + (field.nullable ? ", or clear the field" : "") };
  }
  if (field.kind === "date") {
    const date = typeof raw === "string" ? parseDateOnly(raw) : null;
    return date ? { ok: true, value: date } : { ok: false, error: "Write a date as YYYY-MM-DD" };
  }
  const read = ${readValue}(raw, asImportField(field), false);
  if ("error" in read) return { ok: false, error: read.error };
  if ("omit" in read && read.omit) return { ok: false, error: "Choose a value" };
  return { ok: true, value: (read as { value: unknown }).value };
}

/**
 * Validates a bulk change for a model and resolves it into the values every targeted record gets.
 * 'today' is the attempt's Current date (see resolveBulkToday); a "today" assignment without it is
 * refused. Every problem is reported at once, so the shared form can show them all.
 */
export function parseBulkPatch(config: ModelBulkConfig, raw: unknown, today: string | null): BulkPatchResult {
  if (!Array.isArray(raw)) return { ok: false, issues: [{ message: "The change must be a list of field assignments" }] };
  if (raw.length === 0) return { ok: false, issues: [{ message: "Choose at least one field to change" }] };

  const fields = new Map(config.fields.map((f) => [f.name, f]));
  const excluded = new Map(config.excluded.map((f) => [f.name, f]));
  const seen = new Set<string>();
  const changes: BulkChange[] = [];
  const issues: BulkFieldIssue[] = [];

  for (const entry of raw) {
    const assignment = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const name = assignment.field;
    if (typeof name !== "string" || name === "") {
      issues.push({ message: "Each assignment needs a field name" });
      continue;
    }
    if (seen.has(name)) {
      issues.push({ field: name, message: name + " is listed more than once" });
      continue;
    }
    seen.add(name);
    const field = fields.get(name);
    if (!field) {
      const why = excluded.get(name);
      issues.push({ field: name, message: why ? why.label + " can't be changed in bulk: " + why.reason : config.model + " has no field " + name + " that can be changed in bulk" });
      continue;
    }

    switch (assignment.action) {
      case "set": {
        const read = readBulkValue(field, assignment.value);
        if (read.ok) changes.push({ field, value: read.value, action: "set" });
        else issues.push({ field: name, message: field.label + ": " + read.error });
        break;
      }
      case "clear":
        if (field.nullable) changes.push({ field, value: null, action: "clear" });
        else issues.push({ field: name, message: field.label + " requires a value, so it can't be cleared" });
        break;
      case "today":
        if (field.kind !== "date") issues.push({ field: name, message: "Current date is only offered for date fields" });
        else if (!today) issues.push({ field: name, message: "Current date needs your browser's time zone" });
        else changes.push({ field, value: today, action: "today" });
        break;
      default:
        issues.push({ field: name, message: field.label + ': the action must be "set", "clear" or "today"' });
    }
  }

  return issues.length > 0 ? { ok: false, issues } : { ok: true, changes };
}

/**
 * How one record departs from the shared change, on a field the change writes: its own value, a
 * NULL clear, or "keep" to leave that field of this record unchanged.
 */
export type BulkOverrideAssignment =
  | { field: string; action: "set"; value: unknown }
  | { field: string; action: "clear" }
  | { field: string; action: "keep" };

/** Per record id, per field: the record's own action and value (null for a clear). */
export type BulkOverrides = Map<string, Map<string, { action: "set" | "clear" | "keep"; value: unknown }>>;

/**
 * Validates per-record overrides ({ [id]: BulkOverrideAssignment[] }) against the change: only
 * fields the change writes can be overridden, and values follow the field's rules. Every problem
 * is reported at once, naming the record and the field.
 */
export function parseBulkOverrides(changes: BulkChange[], raw: unknown): { ok: true; overrides: BulkOverrides } | { ok: false; issues: BulkFieldIssue[] } {
  const overrides: BulkOverrides = new Map();
  if (raw === undefined || raw === null) return { ok: true, overrides };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, issues: [{ message: "overrides must map record ids to field assignments" }] };

  const byName = new Map(changes.map((c) => [c.field.name, c.field]));
  const issues: BulkFieldIssue[] = [];
  for (const [id, entries] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(entries)) {
      issues.push({ id, message: "Record " + id + ": overrides must be a list of field assignments" });
      continue;
    }
    const own = new Map<string, { action: "set" | "clear" | "keep"; value: unknown }>();
    for (const entry of entries) {
      const assignment = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
      const name = typeof assignment.field === "string" ? assignment.field : "";
      const field = byName.get(name);
      if (!field) {
        issues.push({ id, field: name || undefined, message: "Record " + id + ": " + (name || "a field") + " isn't part of this update" });
        continue;
      }
      if (own.has(name)) {
        issues.push({ id, field: name, message: "Record " + id + ": " + field.label + " is overridden more than once" });
        continue;
      }
      if (assignment.action === "keep") own.set(name, { action: "keep", value: undefined });
      else if (assignment.action === "clear") {
        if (field.nullable) own.set(name, { action: "clear", value: null });
        else issues.push({ id, field: name, message: "Record " + id + ": " + field.label + " requires a value, so it can't be cleared" });
      } else if (assignment.action === "set") {
        const read = readBulkValue(field, assignment.value);
        if (read.ok) own.set(name, { action: "set", value: read.value });
        else issues.push({ id, field: name, message: "Record " + id + ": " + field.label + ": " + read.error });
      } else {
        issues.push({ id, field: name, message: "Record " + id + ': the action must be "set", "clear" or "keep"' });
      }
    }
    if (own.size > 0) overrides.set(id, own);
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, overrides };
}

/** The change one record gets: the shared change with its overrides applied (a kept field is left out). */
export function rowChanges(changes: BulkChange[], overrides: BulkOverrides, id: string): BulkChange[] {
  const own = overrides.get(id);
  if (!own) return changes;
  return changes.flatMap((change): BulkChange[] => {
    const override = own.get(change.field.name);
    if (!override) return [change];
    if (override.action === "keep") return [];
    return [{ field: change.field, value: override.value, action: override.action }];
  });
}

/** Whether a change uses Current date, so the attempt resolves one. */
export function usesToday(raw: unknown): boolean {
  return Array.isArray(raw) && raw.some((entry) => entry && typeof entry === "object" && (entry as { action?: unknown }).action === "today");
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A date-only value as "YYYY-MM-DD", however the database client returned it: text from SQLite,
 * a Date at UTC midnight from Prisma, a Date at local midnight from node-postgres or mysql2.
 */
function dateOnlyKey(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const utcMidnight = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
    return utcMidnight
      ? value.getUTCFullYear() + "-" + pad(value.getUTCMonth() + 1) + "-" + pad(value.getUTCDate())
      : value.getFullYear() + "-" + pad(value.getMonth() + 1) + "-" + pad(value.getDate());
  }
  const text = String(value).trim();
  return /^\\d{4}-\\d{2}-\\d{2}/.test(text) ? text.slice(0, 10) : text;
}

/**
 * A comparable key for a field's value, whether submitted (canonical) or read back from the
 * database in its own representation: numbers as numbers, decimals and bigints by value, dates
 * and date-times as instants or calendar dates, booleans from 1/0, NULL distinct from "".
 */
export function bulkValueKey(field: Pick<BulkField, "kind">, value: unknown): string {
  if (value === null || value === undefined) return "\\u0000null";
  switch (field.kind) {
    case "date":
      return dateOnlyKey(value);
    case "datetime": {
      if (value instanceof Date) return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
      // A date-time without a zone (SQLite's CURRENT_TIMESTAMP, MySQL's DATETIME text) is UTC, as the panel writes it.
      const parsed = ${parseIsoDate}(String(value).trim());
      return parsed ? parsed.toISOString() : String(value);
    }
    case "enum":
    case "string":
      return "s:" + String(value);
    default:
      return ${valueKey}(field.kind, value);
  }
}

/**
 * A field's value in the plain JSON form reviews and results carry, whatever the database client
 * returned: dates as "YYYY-MM-DD", date-times as ISO instants, decimals and bigints as their
 * digits, booleans as true/false. Comparing two of these with sameBulkValue agrees with comparing
 * the originals.
 */
export function plainBulkValue(field: Pick<BulkField, "kind">, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (field.kind) {
    case "date":
      return dateOnlyKey(value);
    case "datetime": {
      const key = bulkValueKey(field, value);
      return key.startsWith("\\u0000") ? null : key;
    }
    case "bigint":
    case "decimal":
      return typeof value === "bigint" ? value.toString() : String(value);
    case "boolean":
      return bulkValueKey(field, value) === "true";
    case "int":
    case "float":
      return typeof value === "number" ? value : Number(value);
    default:
      return String(value);
  }
}

/** Whether two values of a field are the same value. */
export function sameBulkValue(field: Pick<BulkField, "kind">, a: unknown, b: unknown): boolean {
  return bulkValueKey(field, a) === bulkValueKey(field, b);
}

/** The changes a record doesn't already hold: what an update of it would actually write. */
export function effectiveChanges(changes: BulkChange[], row: Record<string, unknown>): BulkChange[] {
  return changes.filter((change) => !sameBulkValue(change.field, row[change.field.name], change.value));
}

/** A record's id as text, the form ids travel in and are compared by (a bigint as its digits). */
export function bulkIdKey(value: unknown): string {
  return typeof value === "bigint" ? value.toString() : String(value);
}

/**
 * Reviewed ids converted to the id column's type, distinct and in order, or null when any can't be
 * such an id (so no record could match it).
 */
export function parseBulkIds(raw: unknown, kind: BulkIdKind): (string | number | bigint)[] | null {
  if (!Array.isArray(raw)) return null;
  const ids: (string | number | bigint)[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const id = kind === "int" ? ${parseRecordId}(value, "int") : kind === "bigint" ? ${parseRecordId}(value, "bigint") : ${parseRecordId}(value, "string");
    if (id === null) return null;
    const key = bulkIdKey(id);
    if (seen.has(key)) continue;
    seen.add(key);
    ids.push(id);
  }
  return ids;
}
`;

export default writeBulkUpdate;
