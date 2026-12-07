import { code, imp } from "ts-poet";

const ExportError = imp("ExportError@@/lib/export/request");
const ExportSelection = imp("t:ExportSelection@@/lib/export/request");

// Written to lib/export/budget.ts: the byte budget of one export. The row limit alone doesn't bound
// memory, because a few records with large text or attachments can be any size, so the rows read
// and the file generated are both counted, and an export over the budget is refused before any
// file is offered.
const writeExportBudget = () => code`
/** Bytes one export may read and generate unless the server sets ACARAJE_EXPORT_MAX_BYTES: 64 MiB. */
export const DEFAULT_EXPORT_BYTE_LIMIT = 64 * 1024 * 1024;

/**
 * The server's byte budget: ACARAJE_EXPORT_MAX_BYTES when set, else DEFAULT_EXPORT_BYTE_LIMIT. A
 * value that isn't a positive whole number is a configuration mistake, reported instead of guessed at.
 */
export function readExportByteLimit(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_EXPORT_BYTE_LIMIT;
  const limit = Number(raw);
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new ${ExportError}("misconfigured", "ACARAJE_EXPORT_MAX_BYTES must be a positive whole number of bytes (got " + JSON.stringify(raw) + ")");
  }
  return limit;
}

/** A byte count for people: "64 MiB", "1.5 MiB", "64 KiB", "900 bytes". */
function formatBytes(bytes: number): string {
  const units: [number, string][] = [[1024 * 1024 * 1024, "GiB"], [1024 * 1024, "MiB"], [1024, "KiB"]];
  for (const [size, unit] of units) {
    if (bytes >= size) return Number((bytes / size).toFixed(1)).toLocaleString("en-US") + " " + unit;
  }
  return bytes.toLocaleString("en-US") + " bytes";
}

export function byteLimitError(limit: number): ${ExportError} {
  return new ${ExportError}(
    "byte-limit",
    "This export is larger than the " + formatBytes(limit) + " an export can hold. Export fewer columns or refine the filters and try again.",
    { limit },
  );
}

/** The UTF-8 size of a string, without encoding it. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/** Counts bytes against one budget and refuses (byteLimitError) as soon as the total passes it. */
export class ExportByteBudget {
  readonly limit: number;
  private used = 0;

  constructor(limit: number) {
    if (!(limit > 0)) throw new RangeError("An export byte budget must be a positive number of bytes");
    this.limit = limit;
  }

  spend(bytes: number): void {
    this.used += bytes;
    if (this.used > this.limit) throw byteLimitError(this.limit);
  }

  spendText(text: string): void {
    this.spend(utf8Length(text));
  }
}

/** The size of one value as a database client returned it. */
function valueBytes(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "string") return utf8Length(value);
  if (typeof Uint8Array !== "undefined" && value instanceof Uint8Array) return value.byteLength;
  if (typeof value === "object" && !(value instanceof Date)) {
    // JSON values and Prisma's Decimal: the size of their JSON text.
    return utf8Length(JSON.stringify(value, (_key, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "");
  }
  // Numbers, booleans, big integers and dates.
  return 8;
}

/**
 * Counts the values an export read against the byte budget, stopping at the first one past it, so
 * an export over the budget is refused before any file is generated.
 */
export function checkReadBytes(selection: ${ExportSelection}, limit: number): void {
  const budget = new ExportByteBudget(limit);
  for (const row of selection.rows) {
    for (const column of selection.columns) budget.spend(valueBytes(row[column.key]));
  }
}
`;

export default writeExportBudget;
