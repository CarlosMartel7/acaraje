import { code, imp } from "ts-poet";

const zipSync = imp("zipSync@fflate");
const strToU8 = imp("strToU8@fflate");
const ExportSelection = imp("t:ExportSelection@@/lib/export/request");
const ExportError = imp("ExportError@@/lib/export/request");
const ExportByteBudget = imp("ExportByteBudget@@/lib/export/budget");
const ExportColumn = imp("t:ExportColumn@@/lib/export/columns");
const ExportValue = imp("t:ExportValue@@/lib/export/values");
const ExportValueOptions = imp("t:ExportValueOptions@@/lib/export/values");
const normalizeExportValue = imp("normalizeExportValue@@/lib/export/values");
const compactJson = imp("compactJson@@/lib/export/values");

// Written to lib/export/xlsx.ts: a one-sheet Office Open XML workbook, written directly so every
// cell's type is decided here, from the column's type, never guessed by a library or by Excel.
const writeExportXlsx = () => code`
/** Excel's limits: characters in one cell, rows and columns in one sheet. */
export const XLSX_MAX_CELL_LENGTH = 32_767;
export const XLSX_MAX_ROWS = 1_048_576;
export const XLSX_MAX_COLUMNS = 16_384;

/** Digits an Excel number keeps; numbers with more are stored as text so none is lost. */
const EXCEL_DIGITS = 15;

// A fixed timestamp for every entry, so the same rows always give the same file.
const ZIP_MTIME = new Date("2000-01-01T00:00:00Z");

const STYLE_HEADER = 1;
const STYLE_DATETIME = 2;
const STYLE_DATE = 3;

type Cell =
  | { kind: "text"; text: string; style?: number }
  | { kind: "number"; value: string; style?: number }
  | { kind: "boolean"; value: boolean };

function columnLetters(index: number): string {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return letters;
}

/**
 * Text as an XML string. Characters XML can't hold (most control characters, unpaired surrogates)
 * use Excel's own _xHHHH_ escape, and text that already looks like one has its "_" escaped, so
 * Excel shows exactly the original text.
 */
function xmlText(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const isHigh = c >= 0xd800 && c <= 0xdbff;
    const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
    if (isHigh && next >= 0xdc00 && next <= 0xdfff) {
      out += text[i] + text[i + 1];
      i++;
      continue;
    }
    const allowed = c === 0x09 || c === 0x0a || c === 0x0d || (c >= 0x20 && c < 0xd800) || (c >= 0xe000 && c <= 0xfffd);
    if (!allowed) {
      out += "_x" + c.toString(16).toUpperCase().padStart(4, "0") + "_";
    } else if (text[i] === "_" && /^_x[0-9A-Fa-f]{4}_/.test(text.slice(i, i + 7))) {
      out += "_x005F_";
    } else if (text[i] === "&") {
      out += "&amp;";
    } else if (text[i] === "<") {
      out += "&lt;";
    } else if (text[i] === ">") {
      out += "&gt;";
    } else if (text[i] === '"') {
      out += "&quot;";
    } else {
      out += text[i];
    }
  }
  return out;
}

/**
 * Whether a number's text fits an Excel number exactly: at most 15 significant digits, in plain or
 * exponent notation. The one rule for JavaScript numbers and decimal text alike.
 */
function fitsExcelNumber(text: string): boolean {
  const match = /^-?(\\d+)(?:\\.(\\d+))?(?:e[-+]?\\d+)?$/i.exec(text);
  if (!match) return false;
  const digits = (match[1] + (match[2] ?? "")).replace(/^0+/, "").replace(/0+$/, "");
  return digits.length <= EXCEL_DIGITS && Number.isFinite(Number(text));
}

// Excel's 1900 date system counts days from 1899-12-30 for every date from 1900-03-01 on.
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const EXCEL_FIRST_SAFE_MS = Date.UTC(1900, 2, 1);
const EXCEL_LAST_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
const MS_PER_DAY = 86_400_000;

/**
 * An ISO date-time as an Excel date cell when Excel can show it faithfully: a UTC instant ("Z"),
 * a wall-clock time without a zone, or a date, inside Excel's date range. A time with another UTC
 * offset would lose its zone, so it stays text.
 */
function dateCell(text: string): Cell {
  const match = /^(\\d{4})-(\\d{2})-(\\d{2})(?:T(\\d{2}):(\\d{2})(?::(\\d{2})(?:\\.(\\d{1,3})\\d*)?)?(Z)?)?$/.exec(text);
  if (!match) return { kind: "text", text };
  const [, y, mo, d, h, mi, s, ms] = match;
  const time = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h ?? 0), Number(mi ?? 0), Number(s ?? 0), Number((ms ?? "0").padEnd(3, "0")));
  const roundTrips = new Date(time).getUTCDate() === Number(d) && new Date(time).getUTCMonth() === Number(mo) - 1;
  if (!roundTrips || time < EXCEL_FIRST_SAFE_MS || time > EXCEL_LAST_MS) return { kind: "text", text };
  const serial = (time - EXCEL_EPOCH_MS) / MS_PER_DAY;
  return { kind: "number", value: String(serial), style: h === undefined ? STYLE_DATE : STYLE_DATETIME };
}

/** The cell for one value, typed by its column. Null values have no cell. */
function cellFor(column: ${ExportColumn}, value: ${ExportValue}): Cell | null {
  if (value === null) return null;
  if (typeof value === "object") return { kind: "text", text: ${compactJson}(value.json) };
  if (typeof value === "boolean") return { kind: "boolean", value };
  if (typeof value === "number") {
    // Excel shows 15 significant digits; a number with more would lose some, so it stays text.
    const text = String(value);
    return fitsExcelNumber(text) ? { kind: "number", value: text } : { kind: "text", text };
  }
  switch (column.type) {
    case "integer":
    case "bigint":
    case "decimal":
    case "float":
      return fitsExcelNumber(value) ? { kind: "number", value } : { kind: "text", text: value };
    case "datetime":
      return dateCell(value);
    default:
      // UUIDs, identifiers with leading zeros and all other text stay text.
      return { kind: "text", text: value };
  }
}

function cellXml(ref: string, cell: Cell): string {
  const style = "style" in cell && cell.style ? ' s="' + cell.style + '"' : "";
  if (cell.kind === "boolean") return '<c r="' + ref + '" t="b"><v>' + (cell.value ? 1 : 0) + "</v></c>";
  if (cell.kind === "number") return '<c r="' + ref + '"' + style + "><v>" + cell.value + "</v></c>";
  return '<c r="' + ref + '"' + style + ' t="inlineStr"><is><t xml:space="preserve">' + xmlText(cell.text) + "</t></is></c>";
}

function cellTooLarge(column: ${ExportColumn}, row: number, length: number): ${ExportError} {
  return new ${ExportError}(
    "cell-too-large",
    'A value in column "' + column.label + '" (row ' + row + ") has " + length.toLocaleString("en-US") +
      " characters, more than the " + XLSX_MAX_CELL_LENGTH.toLocaleString("en-US") +
      " an Excel cell can hold. Export as CSV or JSON instead.",
    { column: column.label, row, length },
  );
}

/** A worksheet name Excel accepts: no []:*?/\\ characters, at most 31 characters, never empty. */
function sheetName(name: string): string {
  const cleaned = name.replace(/[\\[\\]:*?/\\\\]/g, " ").slice(0, 31).trim();
  return cleaned || "Export";
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
  '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
  '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
  "</Types>";

const ROOT_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
  "</Relationships>";

const WORKBOOK_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
  '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
  "</Relationships>";

// Styles: 0 default, 1 bold header, 2 date-time, 3 date.
const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  "</cellXfs>" +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>";

function workbookXml(name: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="' + xmlText(sheetName(name)) + '" sheetId="1" r:id="rId1"/></sheets>' +
    "</workbook>"
  );
}

/**
 * The selection as an XLSX workbook: a bold, frozen header row of labels, then one row per record.
 * Numbers, booleans and dates are native cells when Excel holds them exactly; UUIDs, text with
 * leading zeros, numbers past 15 digits, arrays and objects (compact JSON) are text. Nulls are
 * empty. A value Excel can't hold is refused, naming its column, before any file exists, and so is a
 * worksheet whose XML would pass 'maxBytes' (byte-limit).
 */
export function serializeXlsx(
  selection: ${ExportSelection},
  options: ${ExportValueOptions} & { sheetName: string; maxBytes: number },
): Uint8Array {
  const { columns, rows } = selection;
  // The worksheet XML is what the export holds in memory before it is compressed, so it is what counts.
  const budget = new ${ExportByteBudget}(options.maxBytes);
  if (rows.length + 1 > XLSX_MAX_ROWS || columns.length > XLSX_MAX_COLUMNS) {
    throw new ${ExportError}(
      "format-row-limit",
      "An Excel sheet holds at most " + (XLSX_MAX_ROWS - 1).toLocaleString("en-US") + " rows and " +
        XLSX_MAX_COLUMNS.toLocaleString("en-US") + " columns. Export as CSV or JSON instead.",
      { rows: rows.length, columns: columns.length },
    );
  }

  const letters = columns.map((_, i) => columnLetters(i));
  const sheetRows: string[] = [];

  const header = columns.map((column, i) => {
    if (column.label.length > XLSX_MAX_CELL_LENGTH) throw cellTooLarge(column, 1, column.label.length);
    return cellXml(letters[i] + "1", { kind: "text", text: column.label, style: STYLE_HEADER });
  });
  sheetRows.push('<row r="1">' + header.join("") + "</row>");
  budget.spendText(sheetRows[0]);

  rows.forEach((row, r) => {
    const rowNumber = r + 2;
    const cells: string[] = [];
    columns.forEach((column, i) => {
      const cell = cellFor(column, ${normalizeExportValue}(column, row[column.key], options));
      if (!cell) return;
      if (cell.kind === "text" && cell.text.length > XLSX_MAX_CELL_LENGTH) throw cellTooLarge(column, rowNumber, cell.text.length);
      cells.push(cellXml(letters[i] + rowNumber, cell));
    });
    const rowXml = '<row r="' + rowNumber + '">' + cells.join("") + "</row>";
    budget.spendText(rowXml);
    sheetRows.push(rowXml);
  });

  const sheet =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    "<sheetData>" + sheetRows.join("") + "</sheetData>" +
    "</worksheet>";

  return ${zipSync}(
    {
      "[Content_Types].xml": ${strToU8}(CONTENT_TYPES),
      "_rels/.rels": ${strToU8}(ROOT_RELS),
      "xl/workbook.xml": ${strToU8}(workbookXml(options.sheetName)),
      "xl/_rels/workbook.xml.rels": ${strToU8}(WORKBOOK_RELS),
      "xl/styles.xml": ${strToU8}(STYLES),
      "xl/worksheets/sheet1.xml": ${strToU8}(sheet),
    },
    { level: 6, mtime: ZIP_MTIME },
  );
}
`;

export default writeExportXlsx;
