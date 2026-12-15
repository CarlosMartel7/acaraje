import { code, imp } from "ts-poet";

const ExportSelection = imp("t:ExportSelection@@/lib/export/request");
const ExportColumn = imp("t:ExportColumn@@/lib/export/columns");
const ExportValue = imp("t:ExportValue@@/lib/export/values");
const ExportValueOptions = imp("t:ExportValueOptions@@/lib/export/values");
const normalizeExportValue = imp("normalizeExportValue@@/lib/export/values");
const compactJson = imp("compactJson@@/lib/export/values");
const ExportByteBudget = imp("ExportByteBudget@@/lib/export/budget");

// Written to lib/export/csv.ts: CSV per RFC 4180, with the panel's labels and column order.
const writeExportCsv = () => code`
/** Marks the file as UTF-8 for spreadsheet apps that would otherwise guess another encoding. */
const UTF8_BOM = "\\uFEFF";
const LINE_END = "\\r\\n";

// Cells starting with these are run as formulas by spreadsheet apps (CSV injection).
const FORMULA_START = /^[=+\\-@\\t\\r]/;

/** Quotes a cell when it holds a separator, a quote or a line break, doubling inner quotes. */
function escapeCell(text: string): string {
  return /[",\\r\\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

/** Text a spreadsheet app must not run: a leading apostrophe keeps a value that starts like a formula as text. */
function guardText(text: string): string {
  return FORMULA_START.test(text) ? "'" + text : text;
}

// A number in plain or exponent notation: the only text a CSV cell may start with "-" or "+" unguarded.
const PLAIN_NUMBER = /^-?\\d+(\\.\\d+)?(e[-+]?\\d+)?$/i;

const NUMERIC_TYPES: ReadonlySet<string> = new Set(["integer", "bigint", "decimal", "float"]);

/**
 * One CSV cell. Every text cell is guarded against running as a formula, whatever its column type,
 * except a number: a JavaScript number, the text of a numeric column, or a JSON number, and only
 * once it is checked to be a plain number. So negative numbers stay numbers, and text a driver
 * returned for a date, number or boolean column, base64 bytes and JSON text are all guarded.
 */
function cell(column: ${ExportColumn}, value: ${ExportValue}): string {
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  let text: string;
  let numeric: boolean;
  if (typeof value === "object") {
    text = ${compactJson}(value.json);
    numeric = typeof value.json === "number" || typeof value.json === "bigint";
  } else {
    text = String(value);
    numeric = typeof value === "number" || NUMERIC_TYPES.has(column.type);
  }
  return escapeCell(numeric && PLAIN_NUMBER.test(text) ? text : guardText(text));
}

/**
 * The selection as CSV: a header row of labels, then one row per record. Nulls are empty cells,
 * dates ISO 8601, arrays and objects compact JSON in one cell. An empty selection is the header only.
 * Refused (byte-limit) as soon as the file would pass 'maxBytes'.
 */
export function serializeCsv(selection: ${ExportSelection}, options: ${ExportValueOptions} & { maxBytes: number }): string {
  const { columns, rows } = selection;
  const budget = new ${ExportByteBudget}(options.maxBytes);
  const lines: string[] = [];
  const add = (line: string) => {
    budget.spendText(line);
    budget.spend(LINE_END.length);
    lines.push(line);
  };
  budget.spendText(UTF8_BOM);
  add(columns.map((column) => escapeCell(guardText(column.label))).join(","));
  for (const row of rows) {
    add(columns.map((column) => cell(column, ${normalizeExportValue}(column, row[column.key], options))).join(","));
  }
  return UTF8_BOM + lines.join(LINE_END) + LINE_END;
}
`;

export default writeExportCsv;
