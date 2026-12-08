import { code } from "ts-poet";

// Written to lib/import/parse.ts: reads an uploaded import file into rows, within the configured
// limits. Pure (no Node or ORM imports), so the route and the tests run the same code.
const writeImportParse = () => code`
/** The size and row bounds an import file is parsed within. */
export interface ImportLimits {
  maxBytes: number;
  maxRows: number;
}

export const DEFAULT_IMPORT_LIMITS: ImportLimits = { maxBytes: 2 * 1024 * 1024, maxRows: 10_000 };

/**
 * The limits for this server: ACARAJE_IMPORT_MAX_BYTES and ACARAJE_IMPORT_MAX_ROWS when set,
 * otherwise 2 MB and 10,000 rows. A value that isn't a positive whole number is a configuration
 * mistake, reported instead of silently replaced.
 */
export function readImportLimits(env: Record<string, string | undefined> = process.env): ImportLimits {
  return {
    maxBytes: positiveInteger(env, "ACARAJE_IMPORT_MAX_BYTES", DEFAULT_IMPORT_LIMITS.maxBytes),
    maxRows: positiveInteger(env, "ACARAJE_IMPORT_MAX_ROWS", DEFAULT_IMPORT_LIMITS.maxRows),
  };
}

function positiveInteger(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  if (!/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error(\`\${name} must be a positive whole number, got "\${raw}"\`);
  }
  return Number(raw);
}

/** "2 MB", "512 KB", "900 bytes": how a byte limit is shown to the user. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 && bytes % (1024 * 1024) === 0) return \`\${bytes / (1024 * 1024)} MB\`;
  if (bytes >= 1024 * 1024) return \`\${(bytes / (1024 * 1024)).toFixed(1)} MB\`;
  if (bytes >= 1024) return \`\${Math.round(bytes / 1024)} KB\`;
  return \`\${bytes} bytes\`;
}

export type ImportFormat = "csv" | "json";

/** One source row (CSV) or record (JSON), with the number the user knows it by. */
export interface ImportRow {
  /** CSV: the line the row starts on, the header being line 1. JSON: the record's position, from 1. */
  number: number;
  /** Column (CSV header / top-level JSON key) -> value: a string for CSV, any JSON value for JSON. */
  values: Record<string, unknown>;
  /**
   * JSON only: column -> the number exactly as the file wrote it, for each top-level number that a
   * JavaScript number doesn't reproduce digit for digit (9007199254740993.01, 1e2, 10.50). Decimal
   * and BigInt columns read these instead of the rounded number.
   */
  numberText?: Record<string, string>;
}

export interface ParsedImport {
  format: ImportFormat;
  /** "Row" for CSV, "Record" for JSON: how a row's number is labelled. */
  rowLabel: "Row" | "Record";
  /** CSV headers, or every top-level JSON key in order of first appearance. */
  columns: string[];
  rows: ImportRow[];
}

export type ImportFileErrorCode =
  | "UNSUPPORTED_FORMAT"
  | "NOT_UTF8"
  | "EMPTY_FILE"
  | "NO_ROWS"
  | "MALFORMED"
  | "TOO_MANY_ROWS"
  | "FILE_TOO_LARGE";

/** Why a file can't be imported, worded for the person who uploaded it. */
export class ImportFileError extends Error {
  constructor(
    public code: ImportFileErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ImportFileError";
  }
}

export function fileTooLarge(limits: ImportLimits): ImportFileError {
  return new ImportFileError(
    "FILE_TOO_LARGE",
    \`The file is larger than \${formatBytes(limits.maxBytes)}, the import limit. Split it into smaller files.\`,
  );
}

function tooManyRows(limits: ImportLimits, unit: string): ImportFileError {
  return new ImportFileError(
    "TOO_MANY_ROWS",
    \`The file has more than \${limits.maxRows.toLocaleString("en-US")} \${unit}, the import limit. Split it into smaller files.\`,
  );
}

/** The file's format, from its extension. */
export function importFormatOf(fileName: string): ImportFormat {
  const extension = fileName.toLowerCase().match(/\\.([a-z0-9]+)$/)?.[1];
  if (extension === "csv" || extension === "json") return extension;
  throw new ImportFileError("UNSUPPORTED_FORMAT", "Only UTF-8 .csv and .json files can be imported.");
}

/**
 * Reads an uploaded file into rows: UTF-8 CSV with a header row, or UTF-8 JSON holding an array
 * of record objects. Throws ImportFileError for an oversized, unsupported, malformed or empty
 * file, and stops reading as soon as the file has more rows than the limit allows.
 */
export function parseImportFile(fileName: string, bytes: Uint8Array, limits: ImportLimits): ParsedImport {
  const format = importFormatOf(fileName);
  if (bytes.byteLength > limits.maxBytes) throw fileTooLarge(limits);

  let text: string;
  try {
    // Strict decoding (and a leading byte-order mark dropped): anything that isn't UTF-8 is refused
    // rather than imported with replacement characters.
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ImportFileError("NOT_UTF8", "The file isn't valid UTF-8 text. Save it as UTF-8 and upload it again.");
  }
  if (text.trim() === "") throw new ImportFileError("EMPTY_FILE", "The file is empty.");

  return format === "csv" ? parseCsv(text, limits) : parseJson(text, limits);
}

interface CsvRecord {
  cells: string[];
  /** The line the record starts on. */
  line: number;
  /** A line with nothing on it, which is skipped. */
  blank: boolean;
}

/** RFC 4180 CSV: comma-separated, cells optionally in double quotes ("" for a quote inside). */
function* csvRecords(text: string): Generator<CsvRecord> {
  let i = 0;
  let line = 1;
  const isBreak = (ch: string | undefined) => ch === "\\n" || ch === "\\r";

  while (i < text.length) {
    const startLine = line;
    const cells: string[] = [];
    let quotedAny = false;

    for (;;) {
      let cell: string;
      if (text[i] === '"') {
        quotedAny = true;
        const parts: string[] = [];
        let from = ++i;
        for (;;) {
          const quote = text.indexOf('"', i);
          if (quote === -1) {
            throw new ImportFileError("MALFORMED", \`Row \${startLine} has a quoted cell that is never closed.\`);
          }
          if (text[quote + 1] === '"') {
            parts.push(text.slice(from, quote + 1));
            i = from = quote + 2;
            continue;
          }
          parts.push(text.slice(from, quote));
          i = quote + 1;
          break;
        }
        cell = parts.join("");
        line += (cell.match(/\\r\\n|\\r|\\n/g) ?? []).length;
        if (i < text.length && text[i] !== "," && !isBreak(text[i])) {
          throw new ImportFileError("MALFORMED", \`Row \${startLine} has text after a closing quote.\`);
        }
      } else {
        let end = i;
        while (end < text.length && text[end] !== "," && !isBreak(text[end])) {
          if (text[end] === '"') {
            throw new ImportFileError(
              "MALFORMED",
              \`Row \${startLine} has a quote inside an unquoted cell. Put the whole cell in double quotes and double the quote.\`,
            );
          }
          end++;
        }
        cell = text.slice(i, end);
        i = end;
      }
      cells.push(cell);

      if (text[i] === ",") {
        i++;
        continue;
      }
      if (text[i] === "\\r" && text[i + 1] === "\\n") i += 2;
      else if (isBreak(text[i])) i++;
      line++;
      break;
    }

    yield { cells, line: startLine, blank: !quotedAny && cells.length === 1 && cells[0] === "" };
  }
}

function parseCsv(text: string, limits: ImportLimits): ParsedImport {
  let columns: string[] | null = null;
  const rows: ImportRow[] = [];

  for (const record of csvRecords(text)) {
    if (record.blank) continue;

    if (!columns) {
      columns = record.cells.map((cell) => cell.trim());
      const unnamed = columns.findIndex((c) => c === "");
      if (unnamed !== -1) {
        throw new ImportFileError("MALFORMED", \`Column \${unnamed + 1} of the header row has no name. Every column needs a header.\`);
      }
      const duplicate = columns.find((c, index) => columns!.indexOf(c) !== index);
      if (duplicate !== undefined) {
        throw new ImportFileError("MALFORMED", \`The header row names the column "\${duplicate}" more than once.\`);
      }
      continue;
    }

    if (record.cells.length !== columns.length) {
      throw new ImportFileError(
        "MALFORMED",
        \`Row \${record.line} has \${record.cells.length} cells, but the header row has \${columns.length}.\`,
      );
    }
    if (rows.length === limits.maxRows) throw tooManyRows(limits, "rows");
    // fromEntries defines own properties, so a column named "__proto__" stays a plain column.
    const values: Record<string, unknown> = Object.fromEntries(columns.map((column, index) => [column, record.cells[index]]));
    rows.push({ number: record.line, values });
  }

  if (!columns) throw new ImportFileError("EMPTY_FILE", "The file is empty.");
  if (rows.length === 0) throw new ImportFileError("NO_ROWS", "The file has a header row but no rows to import.");
  return { format: "csv", rowLabel: "Row", columns, rows };
}

function parseJson(text: string, limits: ImportLimits): ParsedImport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ImportFileError("MALFORMED", \`The file isn't valid JSON (\${detail}).\`);
  }
  if (!Array.isArray(data)) {
    throw new ImportFileError("MALFORMED", "The JSON file must hold an array of records, like [{ \\"name\\": \\"...\\" }].");
  }
  if (data.length > limits.maxRows) throw tooManyRows(limits, "records");
  if (data.length === 0) throw new ImportFileError("NO_ROWS", "The JSON array has no records to import.");

  const columns: string[] = [];
  const seen = new Set<string>();
  const rows = data.map((record, index): ImportRow => {
    if (record === null || typeof record !== "object" || Array.isArray(record)) {
      throw new ImportFileError("MALFORMED", \`Record \${index + 1} isn't an object. Every array item must be a record like { "name": "..." }.\`);
    }
    for (const key of Object.keys(record)) {
      if (!seen.has(key)) {
        seen.add(key);
        columns.push(key);
      }
    }
    return { number: index + 1, values: { ...(record as Record<string, unknown>) } };
  });

  // Every record is an object now, which is what the scan expects.
  recordNumberTexts(text).forEach((numbers, index) => {
    const exact = [...numbers].filter(([, source]) => String(Number(source)) !== source);
    if (exact.length > 0) rows[index].numberText = Object.fromEntries(exact);
  });

  return { format: "json", rowLabel: "Record", columns, rows };
}

const JSON_SPACE = /[ \\t\\n\\r]/;

/**
 * For each record of a JSON array (text JSON.parse already accepted), its top-level keys whose
 * value is a number, with the number's source text. A key given twice keeps its last value, as
 * JSON.parse does.
 */
function recordNumberTexts(text: string): Map<string, string>[] {
  let i = 0;
  const space = () => {
    while (i < text.length && JSON_SPACE.test(text[i])) i++;
  };
  const records: Map<string, string>[] = [];

  space();
  i++; // [
  for (;;) {
    space();
    if (text[i] === "]") break;
    if (text[i] === ",") {
      i++;
      continue;
    }
    i++; // {
    const numbers = new Map<string, string>();
    for (;;) {
      space();
      if (text[i] === "}") {
        i++;
        break;
      }
      if (text[i] === ",") {
        i++;
        continue;
      }
      const keyEnd = skipJsonValue(text, i);
      const key = JSON.parse(text.slice(i, keyEnd)) as string;
      i = keyEnd;
      space();
      i++; // :
      space();
      const valueEnd = skipJsonValue(text, i);
      if (text[i] === "-" || (text[i] >= "0" && text[i] <= "9")) numbers.set(key, text.slice(i, valueEnd));
      else numbers.delete(key);
      i = valueEnd;
    }
    records.push(numbers);
  }
  return records;
}

/** Where the JSON value starting at \`start\` ends, in text known to be valid JSON. */
function skipJsonValue(text: string, start: number): number {
  let i = start;
  let depth = 0;
  do {
    const ch = text[i];
    if (ch === '"') {
      i++;
      while (text[i] !== '"') i += text[i] === "\\\\" ? 2 : 1;
      i++;
    } else if (ch === "{" || ch === "[") {
      depth++;
      i++;
    } else if (ch === "}" || ch === "]") {
      depth--;
      i++;
    } else if (depth > 0) {
      i++;
    } else {
      // A number, true, false or null at the top: it runs to the next delimiter.
      while (i < text.length && !/[,}\\] \\t\\n\\r]/.test(text[i])) i++;
    }
  } while (depth > 0);
  return i;
}
`;

export default writeImportParse;
