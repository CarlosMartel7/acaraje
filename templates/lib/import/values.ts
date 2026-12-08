import { code, imp } from "ts-poet";

const ImportField = imp("t:ImportField@@/lib/import/metadata");
const ImportValueKind = imp("t:ImportValueKind@@/lib/import/metadata");

// Written to lib/import/values.ts: turns one imported cell or JSON value into the value a column
// stores, by the column's kind, refusing anything that would need guessing. Pure.
const writeImportValues = () => code`
/**
 * The outcome of reading one value: omitted (the column is left out so its default applies), a
 * value to write, or why it was refused.
 */
export type ValueResult = { omit: true } | { omit?: false; value: unknown } | { omit?: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INTEGER = /^[+-]?\\d+$/;
const DECIMAL = /^[+-]?(\\d+\\.?\\d*|\\.\\d+)([eE][+-]?\\d+)?$/;
const ISO_DATE = /^(\\d{4})-(\\d{2})-(\\d{2})(?:[T ](\\d{2}):(\\d{2})(?::(\\d{2})(?:\\.(\\d{1,9}))?)?(Z|[+-]\\d{2}:?\\d{2})?)?$/i;
const INT_MIN = -2147483648;
const INT_MAX = 2147483647;
// The signed 64-bit range, written out: panels compile with target es5, where ** on bigint (ES2016)
// and bigint literals (ES2020) don't type-check.
const BIGINT_MIN = BigInt("-9223372036854775808");
const BIGINT_MAX = BigInt("9223372036854775807");

const KIND_NAMES: Record<${ImportValueKind}, string> = {
  string: "text",
  uuid: "a full UUID",
  int: "a whole number",
  bigint: "a whole number",
  float: "a number",
  decimal: "a number",
  boolean: "true or false",
  datetime: "an ISO 8601 date, like 2024-05-31 or 2024-05-31T14:30:00Z",
  json: "JSON",
  enum: "one of the allowed values",
};

function preview(raw: unknown): string {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw);
  return text.length > 40 ? \`\${text.slice(0, 37)}...\` : text;
}

function refuse(raw: unknown, field: ${ImportField}): ValueResult {
  const expected = field.kind === "enum" ? \`one of \${(field.enumValues ?? []).join(", ")}\` : KIND_NAMES[field.kind];
  return { error: \`"\${preview(raw)}" isn't \${expected}\` };
}

/**
 * Reads a value for a column. \`fromCsv\` says whether it is a CSV cell (always text; blank means
 * "leave the column out") or a JSON value (typed; null means null, an absent key means "leave the
 * column out", which the caller handles by not calling this).
 *
 * Nothing is coerced beyond reading text in the column's own format: "12" is a whole number in a
 * CSV cell, but a JSON string "12" for an Int column is refused, as is 1.5 for an Int, "yes" for a
 * Boolean, or "abc123" for a UUID. Explicit null is only accepted where the column takes null.
 */
export function readValue(raw: unknown, field: ${ImportField}, fromCsv: boolean): ValueResult {
  if (fromCsv && raw === "") return { omit: true };
  if (raw === null) {
    return field.nullable ? { value: null } : { error: "null isn't allowed: the column requires a value" };
  }

  switch (field.kind) {
    case "string":
      return typeof raw === "string" ? { value: raw } : refuse(raw, field);

    case "uuid":
      return typeof raw === "string" && UUID.test(raw.trim()) ? { value: raw.trim() } : refuse(raw, field);

    case "enum":
      return typeof raw === "string" && (field.enumValues ?? []).includes(raw) ? { value: raw } : refuse(raw, field);

    case "int": {
      const n = fromCsv ? (typeof raw === "string" && INTEGER.test(raw.trim()) ? Number(raw.trim()) : NaN) : raw;
      return typeof n === "number" && Number.isInteger(n) && n >= INT_MIN && n <= INT_MAX ? { value: n } : refuse(raw, field);
    }

    case "bigint": {
      const text = typeof raw === "number" && Number.isSafeInteger(raw) ? String(raw) : typeof raw === "string" ? raw.trim() : "";
      if (!INTEGER.test(text)) return refuse(raw, field);
      const n = BigInt(text);
      // Kept as canonical text: JSON has no 64-bit integers, and each client converts it on write.
      return n >= BIGINT_MIN && n <= BIGINT_MAX ? { value: n.toString() } : refuse(raw, field);
    }

    case "float": {
      if (typeof raw === "number") return Number.isFinite(raw) ? { value: raw } : refuse(raw, field);
      return fromCsv && typeof raw === "string" && DECIMAL.test(raw.trim()) ? { value: Number(raw.trim()) } : refuse(raw, field);
    }

    case "decimal": {
      // Kept as text so no digits are lost to floating point.
      if (typeof raw === "number") return Number.isFinite(raw) ? { value: String(raw) } : refuse(raw, field);
      return typeof raw === "string" && DECIMAL.test(raw.trim()) ? { value: raw.trim() } : refuse(raw, field);
    }

    case "boolean": {
      if (typeof raw === "boolean") return { value: raw };
      if (fromCsv && typeof raw === "string") {
        const text = raw.trim().toLowerCase();
        if (text === "true") return { value: true };
        if (text === "false") return { value: false };
      }
      return refuse(raw, field);
    }

    case "datetime": {
      const date = typeof raw === "string" ? parseIsoDate(raw.trim()) : null;
      return date ? { value: date.toISOString() } : refuse(raw, field);
    }

    case "json": {
      if (!fromCsv) return { value: raw };
      try {
        return { value: JSON.parse(raw as string) };
      } catch {
        return { error: \`"\${preview(raw)}" isn't valid JSON\` };
      }
    }
  }
}

/**
 * An ISO 8601 date or date-time, or null. A date-time without a time zone is read as UTC, so the
 * same file imports the same instants on every server. Impossible dates (2024-02-30) are refused
 * rather than rolled over.
 */
export function parseIsoDate(text: string): Date | null {
  const m = text.match(ISO_DATE);
  if (!m) return null;
  const [, y, mo, d, h = "00", mi = "00", s = "00", fraction = "", zone] = m;
  const ms = Number((fraction + "000").slice(0, 3));
  const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), ms);
  const check = new Date(utc);
  if (
    check.getUTCFullYear() !== Number(y) ||
    check.getUTCMonth() !== Number(mo) - 1 ||
    check.getUTCDate() !== Number(d) ||
    check.getUTCHours() !== Number(h) ||
    check.getUTCMinutes() !== Number(mi) ||
    check.getUTCSeconds() !== Number(s)
  ) {
    return null;
  }
  if (!zone || zone.toUpperCase() === "Z") return check;
  const sign = zone[0] === "-" ? -1 : 1;
  const digits = zone.slice(1).replace(":", "");
  const offset = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
  return new Date(utc - offset * 60_000);
}

/**
 * A comparable key for a value of a kind, whether it came from the file or back from the database
 * (which may return an integer as a number, a string or a bigint, a boolean as 1/0, a date as a
 * Date). Used to find duplicates and to match lookups.
 */
export function valueKey(kind: ${ImportValueKind}, value: unknown): string {
  if (value === null || value === undefined) return "\\u0000null";
  switch (kind) {
    case "int":
    case "float":
      return String(Number(value));
    case "bigint":
      return BigInt(value as string | number | bigint).toString();
    case "decimal":
      return normalizeDecimal(String(value));
    case "boolean":
      return value === true || value === 1 || value === "1" || value === "true" ? "true" : "false";
    case "datetime": {
      const date = value instanceof Date ? value : new Date(String(value));
      return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
    }
    case "json":
      return JSON.stringify(value);
    case "uuid":
      return String(value).toLowerCase();
    default:
      return String(value);
  }
}

function normalizeDecimal(text: string): string {
  if (!DECIMAL.test(text) || /e/i.test(text)) return text;
  let [whole, fraction = ""] = text.replace(/^\\+/, "").split(".");
  const negative = whole.startsWith("-");
  whole = whole.replace("-", "").replace(/^0+(?=\\d)/, "") || "0";
  fraction = fraction.replace(/0+$/, "");
  const body = fraction ? \`\${whole}.\${fraction}\` : whole;
  return negative && body !== "0" ? \`-\${body}\` : body;
}
`;

export default writeImportValues;
