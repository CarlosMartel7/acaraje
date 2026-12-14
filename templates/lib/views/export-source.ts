import { code, imp } from "ts-poet";

const ExportColumn = imp("t:ExportColumn@@/lib/export/columns");
const ExportSource = imp("t:ExportSource@@/lib/export/columns");
const ExportValueType = imp("t:ExportValueType@@/lib/export/columns");

/**
 * lib/views/export-source.ts: a view as an export source. Pure, so the export route
 * (lib/views/export.ts) and the view page's export dialog derive the same columns from the same
 * summary.
 */
export const writeViewExportSource = () => code`
// Catalog type names, lower-cased and without length or precision, to the value type they export as.
const INTEGER = new Set(["int", "integer", "int4", "int2", "smallint", "mediumint", "tinyint", "serial", "smallserial"]);
const BIGINT = new Set(["bigint", "int8", "bigserial"]);
const DECIMAL = new Set(["numeric", "decimal", "money"]);
const FLOAT = new Set(["real", "float", "float4", "float8", "double", "double precision"]);
const BOOLEAN = new Set(["boolean", "bool"]);
const DATETIME = new Set(["date", "datetime", "timestamp", "timestamptz", "timestamp without time zone", "timestamp with time zone"]);
const JSON_TYPES = new Set(["json", "jsonb"]);
const BYTES = new Set(["bytea", "blob", "binary", "varbinary", "longblob", "mediumblob", "tinyblob"]);

/** How a view column's values are exported, from the type the catalog reported (text when none). */
export function viewExportType(type: string | null): ${ExportValueType} {
  if (!type) return "string";
  const base = type.trim().toLowerCase().replace(/\\([^)]*\\)/g, "").replace(/\\b(unsigned|zerofill)\\b/g, "").replace(/\\s+/g, " ").trim();
  if (base.endsWith("[]")) return "json";
  if (base === "uuid") return "uuid";
  if (INTEGER.has(base)) return "integer";
  if (BIGINT.has(base)) return "bigint";
  if (DECIMAL.has(base)) return "decimal";
  if (FLOAT.has(base)) return "float";
  if (BOOLEAN.has(base)) return "boolean";
  if (DATETIME.has(base)) return "datetime";
  if (JSON_TYPES.has(base)) return "json";
  if (BYTES.has(base)) return "bytes";
  return "string";
}

/** A view as an export source, named by its id: every verified column, shown by default, and no key. */
export function viewExportSource(view: Views.Summary): ${ExportSource} {
  return {
    name: view.id,
    columns: view.columns.map((column): ${ExportColumn} => ({ key: column.name, label: column.name, type: viewExportType(column.type), visible: true })),
    uniqueKey: [],
  };
}
`;

export default writeViewExportSource;
