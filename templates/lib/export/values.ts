import { code, imp } from "ts-poet";

const ExportColumn = imp("t:ExportColumn@@/lib/export/columns");

// Written to lib/export/values.ts: turns the values the database clients return into one portable
// representation per column type, shared by every export format. Pure, no Node or ORM imports.
const writeExportValues = () => code`
export interface ExportValueOptions {
  /** Export only the last UUID_SUFFIX_LENGTH hex characters of UUID-typed values. */
  uuidSuffix: boolean;
}

export const UUID_SUFFIX_LENGTH = 8;

/**
 * A value ready for any format: null, text, a JavaScript number that holds it exactly, a boolean,
 * or (JSON columns) the decoded JSON. Dates are ISO 8601 text; big integers and decimals are text
 * so no digit is lost.
 */
export type ExportValue = null | string | number | boolean | { json: unknown };

const UUID_PATTERN = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** The last 8 hex characters of a UUID, as text (leading zeros kept). Anything else is returned unchanged. */
export function uuidSuffix(value: string): string {
  if (!UUID_PATTERN.test(value)) return value;
  return value.replace(/-/g, "").slice(-UUID_SUFFIX_LENGTH);
}

function isBytes(value: unknown): value is Uint8Array {
  return typeof Uint8Array !== "undefined" && value instanceof Uint8Array;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/** Text for a value of a column typed as text, whatever the driver returned. */
function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (isBytes(value)) return toBase64(value);
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * A date-time as ISO 8601 text. Date objects are instants (UTC, "Z"). Text from the database is
 * kept as written, only "YYYY-MM-DD HH:MM:SS" (SQLite, MySQL) gets the ISO "T" separator: no zone
 * is added, because the column doesn't say which one it is in. Numbers are left as they are.
 */
function asIsoDateTime(value: unknown): string | number {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  if (typeof value === "number") return value;
  const text = asText(value);
  return /^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}/.test(text) ? text.replace(" ", "T") : text;
}

/** Exact decimal text: Prisma's Decimal and the drivers' numeric strings, never exponent notation. */
function asDecimalText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "bigint") return value.toString();
  if (value && typeof value === "object" && typeof (value as any).toFixed === "function") return (value as any).toFixed();
  return asText(value);
}

function asInteger(value: unknown): string | number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  // pg returns some integer types as text; keep it exact unless it fits a number.
  if (typeof value === "string" && /^-?\\d+$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
  return asText(value);
}

function asFloat(value: unknown): string | number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  // NaN and Infinity have no JSON or spreadsheet number; their text is exact.
  return Number.isFinite(n) ? n : asText(value);
}

function asBoolean(value: unknown): boolean | string {
  if (typeof value === "boolean") return value;
  // SQLite and MySQL store booleans as 0/1.
  if ((typeof value === "number" || typeof value === "bigint") && (Number(value) === 0 || Number(value) === 1)) return Number(value) === 1;
  return asText(value);
}

/**
 * A JSON column's value as the client decoded it. Prisma, pg and mysql2 decode JSON columns, and
 * the SQLite adapter decodes SQLite's raw JSON text (lib/export/kysely-rows.ts), so a string here
 * is a stored JSON string and stays a string.
 */
function asJson(value: unknown): { json: unknown } {
  if (typeof value === "bigint") return { json: value.toString() };
  return { json: value };
}

/** Converts one database value of 'column' into its portable representation. */
export function normalizeExportValue(column: ${ExportColumn}, value: unknown, options: ExportValueOptions): ExportValue {
  if (value === null || value === undefined) return null;
  switch (column.type) {
    case "uuid": {
      const text = asText(value);
      return options.uuidSuffix ? uuidSuffix(text) : text;
    }
    case "string":
    case "enum":
      return asText(value);
    case "integer":
      return asInteger(value);
    case "bigint":
    case "decimal":
      return asDecimalText(value);
    case "float":
      return asFloat(value);
    case "boolean":
      return asBoolean(value);
    case "datetime":
      return asIsoDateTime(value);
    case "json":
      return asJson(value);
    case "bytes":
      return isBytes(value) ? toBase64(value) : asText(value);
  }
}

/** Compact JSON for a JSON value; bigints inside it become text. */
export function compactJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "null";
}
`;

export default writeExportValues;
