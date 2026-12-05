import { code, imp } from "ts-poet";

const ExportSelection = imp("t:ExportSelection@@/lib/export/request");
const ExportColumn = imp("t:ExportColumn@@/lib/export/columns");
const ExportValue = imp("t:ExportValue@@/lib/export/values");
const ExportValueOptions = imp("t:ExportValueOptions@@/lib/export/values");
const normalizeExportValue = imp("normalizeExportValue@@/lib/export/values");
const compactJson = imp("compactJson@@/lib/export/values");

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

/**
 * Text a spreadsheet app must not run: a leading apostrophe keeps a value that starts like a
 * formula as text. Only text columns are guarded, so negative numbers stay numbers.
 */
function guardText(text: string): string {
  return FORMULA_START.test(text) ? "'" + text : text;
}

function cell(column: ${ExportColumn}, value: ${ExportValue}): string {
  if (value === null) return "";
  if (typeof value === "object") return escapeCell(${compactJson}(value.json));
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  const isText = column.type === "string" || column.type === "enum" || column.type === "uuid";
  return escapeCell(isText ? guardText(value) : value);
}

/**
 * The selection as CSV: a header row of labels, then one row per record. Nulls are empty cells,
 * dates ISO 8601, arrays and objects compact JSON in one cell. An empty selection is the header only.
 */
export function serializeCsv(selection: ${ExportSelection}, options: ${ExportValueOptions}): string {
  const { columns, rows } = selection;
  const lines = [columns.map((column) => escapeCell(guardText(column.label))).join(",")];
  for (const row of rows) {
    lines.push(columns.map((column) => cell(column, ${normalizeExportValue}(column, row[column.key], options))).join(","));
  }
  return UTF8_BOM + lines.join(LINE_END) + LINE_END;
}
`;

export default writeExportCsv;
