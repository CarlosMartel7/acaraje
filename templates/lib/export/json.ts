import { code, imp } from "ts-poet";

const ExportSelection = imp("t:ExportSelection@@/lib/export/request");
const ExportValueOptions = imp("t:ExportValueOptions@@/lib/export/values");
const normalizeExportValue = imp("normalizeExportValue@@/lib/export/values");
const compactJson = imp("compactJson@@/lib/export/values");
const ExportByteBudget = imp("ExportByteBudget@@/lib/export/budget");

// Written to lib/export/json.ts: an array of records keyed by the stable field keys.
const writeExportJson = () => code`
/**
 * The selection as a JSON array: one object per record, keys in column order. Nulls, arrays and
 * objects stay native; dates are ISO 8601 strings; big integers and decimals are strings so no
 * digit is lost. An empty selection is "[]". Refused (byte-limit) as soon as the file would pass
 * 'maxBytes': each record is serialized and counted on its own.
 */
export function serializeJson(selection: ${ExportSelection}, options: ${ExportValueOptions} & { maxBytes: number }): string {
  const budget = new ${ExportByteBudget}(options.maxBytes);
  budget.spend(2); // [ and ]
  const records = selection.rows.map((row, i) => {
    // No prototype, so a column named like an Object.prototype member is just a key.
    const record: Record<string, unknown> = Object.create(null);
    for (const column of selection.columns) {
      const value = ${normalizeExportValue}(column, row[column.key], options);
      record[column.key] = value !== null && typeof value === "object" ? value.json : value;
    }
    const text = ${compactJson}(record);
    budget.spendText(text);
    if (i > 0) budget.spend(1); // the separating comma
    return text;
  });
  return "[" + records.join(",") + "]";
}
`;

export default writeExportJson;
