import { code, imp } from "ts-poet";

const resolveListQuery = imp("resolveListQuery@@/lib/crud/resolve-filters");
const findModelConfig = imp("findModelConfig@@/lib/crud/resolve-filters");
const FilterSchema = imp("t:FilterSchema@@/lib/crud/resolve-filters");
const ResolvedGroup = imp("t:ResolvedGroup@@/lib/crud/resolve-filters");
const ResolvedSort = imp("t:ResolvedSort@@/lib/crud/resolve-filters");
const ResolvedNode = imp("t:ResolvedNode@@/lib/crud/resolve-filters");
const RESTRICTED_FIELDS = imp("RESTRICTED_FIELDS@@/lib/export/columns");
const ExportSchema = imp("t:ExportSchema@@/lib/export/columns");
const ExportColumn = imp("t:ExportColumn@@/lib/export/columns");
const ExportSource = imp("t:ExportSource@@/lib/export/columns");
const ExportColumnMode = imp("t:ExportColumnMode@@/lib/export/columns");
const findExportSource = imp("findExportSource@@/lib/export/columns");
const selectExportColumns = imp("selectExportColumns@@/lib/export/columns");

// Written to lib/export/request.ts: validates an export request and resolves it into what the ORM
// adapters (prisma-rows.ts / kysely-rows.ts) select: the source, its columns, the same filter,
// search and order as the panel's list, and the row limit. Pure, no Node or ORM imports.
const writeExportRequest = () => code`
export type ExportFormat = "csv" | "json" | "xlsx";

export const EXPORT_FORMATS: readonly ExportFormat[] = ["csv", "json", "xlsx"];

/** Rows one export may contain unless the server sets ACARAJE_EXPORT_MAX_ROWS. */
export const DEFAULT_EXPORT_ROW_LIMIT = 10_000;

/** Why an export was refused. The route turns these into a JSON error with a matching status. */
export type ExportErrorCode =
  | "invalid-request"
  | "row-limit"
  | "byte-limit"
  | "cell-too-large"
  | "format-row-limit"
  | "misconfigured";

/** A refusal the user can act on (refine the filters, pick another format...); never a partial file. */
export class ExportError extends Error {
  readonly code: ExportErrorCode;
  readonly details: Record<string, string | number>;
  constructor(code: ExportErrorCode, message: string, details: Record<string, string | number> = {}) {
    super(message);
    this.name = "ExportError";
    this.code = code;
    this.details = details;
  }
}

/**
 * The server's row limit: ACARAJE_EXPORT_MAX_ROWS when set, else DEFAULT_EXPORT_ROW_LIMIT. A value
 * that isn't a positive whole number is a configuration mistake, reported instead of guessed at.
 */
export function readExportRowLimit(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_EXPORT_ROW_LIMIT;
  const limit = Number(raw);
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new ExportError("misconfigured", "ACARAJE_EXPORT_MAX_ROWS must be a positive whole number (got " + JSON.stringify(raw) + ")");
  }
  return limit;
}

/** What the export dialog sends: the options it shows plus the list's current filters, search and sort. */
export interface ExportRequestBody {
  format: ExportFormat;
  /** "visible" (default) or "all" authorized columns. */
  columns?: ExportColumnMode;
  /**
   * With "visible": the columns the table shows, in its order (a table can hide, show and reorder
   * columns). Each one must be an authorized column. Absent: the model's default visible columns.
   */
  columnKeys?: string[];
  /** Export the last 8 hex characters of UUID-typed values (default true). */
  uuidSuffix?: boolean;
  filters?: unknown;
  search?: string;
  sortField?: string;
  sortOrder?: Crud.SortOrder;
  /** Only count the matching rows (for the empty and over-limit warnings); no file is generated. */
  preview?: boolean;
}

export interface ResolvedExport {
  /** The model the rows come from, as the filter schema names it. */
  model: string;
  columns: ${ExportColumn}[];
  format: ExportFormat;
  uuidSuffix: boolean;
  preview: boolean;
  filter: ${ResolvedGroup} | null;
  orderBy: ${ResolvedSort}[];
  /**
   * The order batches are read in: orderBy, completed into a total order (see readOrderFor), so
   * no record is skipped or repeated between batches.
   */
  readOrder: ${ResolvedSort}[];
  search: string;
  searchFields: string[];
}

export type ExportResolution = { ok: true; value: ResolvedExport } | { ok: false; error: string };

function optional<T>(body: Record<string, unknown>, key: string, check: (v: unknown) => v is T, fallback: T, expected: string): T {
  const value = body[key];
  if (value === undefined || value === null) return fallback;
  if (!check(value)) throw new ExportError("invalid-request", 'Invalid "' + key + '": expected ' + expected);
  return value;
}

const isString = (v: unknown): v is string => typeof v === "string";
const isBoolean = (v: unknown): v is boolean => typeof v === "boolean";
const isFormat = (v: unknown): v is ExportFormat => EXPORT_FORMATS.includes(v as ExportFormat);
const isColumnMode = (v: unknown): v is ${ExportColumnMode} => v === "visible" || v === "all";
const isSortOrder = (v: unknown): v is Crud.SortOrder => v === "asc" || v === "desc";

/**
 * The columns an export holds: the mode's columns, or with "visible" and \`keys\`, exactly those
 * columns in that order. Only authorized columns can be named, so a key outside them (a restricted
 * field, a relation, a field that doesn't exist) is refused rather than skipped.
 */
function exportColumnsFor(source: ${ExportSource}, mode: ${ExportColumnMode}, keys: unknown): ${ExportColumn}[] {
  if (keys === undefined || keys === null) return ${selectExportColumns}(source, mode);
  if (mode === "all") throw new ExportError("invalid-request", 'Invalid "columnKeys": it only applies to the visible columns');
  if (!Array.isArray(keys) || keys.length === 0 || !keys.every(isString)) {
    throw new ExportError("invalid-request", 'Invalid "columnKeys": expected a non-empty list of column keys');
  }
  const byKey = new Map(source.columns.map((column) => [column.key, column]));
  const columns: ${ExportColumn}[] = [];
  for (const key of keys) {
    const column = byKey.get(key);
    if (!column) throw new ExportError("invalid-request", 'Invalid "columnKeys": "' + key + '" is not a column ' + source.name + " can export");
    if (columns.indexOf(column) !== -1) throw new ExportError("invalid-request", 'Invalid "columnKeys": "' + key + '" is listed twice');
    columns.push(column);
  }
  return columns;
}

/** The first restricted field a filter tree tests, on this model or a related one, if any. */
function restrictedFieldIn(node: ${ResolvedNode} | null): string | null {
  if (!node) return null;
  if (node.type === "condition") return ${RESTRICTED_FIELDS}.includes(node.filter.field) ? node.filter.field : null;
  if (node.type === "relation") return restrictedFieldIn(node.where);
  for (const child of node.children) {
    const found = restrictedFieldIn(child);
    if (found) return found;
  }
  return null;
}

/**
 * The list's order completed into a total one, ascending: by the source's unique key, or, when the
 * schema names none, by every sortable column. Rows tied on all of those are equal in every column
 * that can be compared, so how they split between batches can't change the file.
 */
function readOrderFor(orderBy: ${ResolvedSort}[], uniqueKey: string[], sortable: string[]): ${ResolvedSort}[] {
  const order = [...orderBy];
  const completing = uniqueKey.length > 0 ? uniqueKey : sortable.filter((field) => !${RESTRICTED_FIELDS}.includes(field));
  for (const field of completing) {
    if (!order.some((sort) => sort.field === field)) order.push({ field, order: "asc" });
  }
  return order;
}

/**
 * Validates an export request for 'model'. Filters, search and sort go through the same rules as
 * the list endpoints (resolveListQuery), so the export holds exactly the rows the list pages through,
 * in the same order. Columns are always a subset of the source's authorized columns (in the
 * table's order when it sends its shown columns), and
 * restricted fields can't be filtered, sorted or searched on.
 */
export function resolveExportRequest(
  body: unknown,
  filterSchema: ${FilterSchema},
  exportSchema: ${ExportSchema},
  model: string,
): ExportResolution {
  const found = ${findModelConfig}(filterSchema, model);
  const source = found ? ${findExportSource}(exportSchema, found.name) : null;
  if (!found || !source) return { ok: false, error: "Unknown model " + model };
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid export request: expected a JSON object" };
  }

  const input = body as Record<string, unknown>;
  let parsed;
  try {
    parsed = {
      format: input.format,
      columns: optional(input, "columns", isColumnMode, "visible", '"visible" or "all"'),
      uuidSuffix: optional(input, "uuidSuffix", isBoolean, true, "true or false"),
      search: optional(input, "search", isString, "", "a string"),
      sortField: optional(input, "sortField", isString, "", "a string"),
      sortOrder: optional(input, "sortOrder", isSortOrder, "desc", '"asc" or "desc"'),
      preview: optional(input, "preview", isBoolean, false, "true or false"),
    };
  } catch (err) {
    if (err instanceof ExportError) return { ok: false, error: err.message };
    throw err;
  }
  if (!isFormat(parsed.format)) return { ok: false, error: 'Invalid "format": expected "csv", "json" or "xlsx"' };

  const query = ${resolveListQuery}(
    { filters: input.filters, sortField: parsed.sortField, sortOrder: parsed.sortOrder },
    filterSchema,
    found.name,
  );
  if (!query.ok) return { ok: false, error: query.error };
  // A restricted field is never exported, so it can't be probed through filters or sorting either.
  const restricted = restrictedFieldIn(query.filter) ?? (${RESTRICTED_FIELDS}.includes(parsed.sortField) ? parsed.sortField : null);
  if (restricted) return { ok: false, error: 'Field "' + restricted + '" cannot be used in an export' };

  let columns: ${ExportColumn}[];
  try {
    columns = exportColumnsFor(source, parsed.columns, input.columnKeys);
  } catch (err) {
    if (err instanceof ExportError) return { ok: false, error: err.message };
    throw err;
  }
  if (columns.length === 0) return { ok: false, error: found.name + " has no columns that can be exported" };

  return {
    ok: true,
    value: {
      model: found.name,
      columns,
      format: parsed.format,
      uuidSuffix: parsed.uuidSuffix,
      preview: parsed.preview,
      filter: query.filter,
      orderBy: query.orderBy,
      readOrder: readOrderFor(query.orderBy, source.uniqueKey, Object.keys(found.config.fieldKinds)),
      search: parsed.search,
      // Free-text search never matches restricted fields.
      searchFields: found.config.searchFields.filter((field) => !${RESTRICTED_FIELDS}.includes(field)),
    },
  };
}

/** The refusal for a result over the limit: nothing is generated, the user refines the filters. */
export function rowLimitError(matching: number, limit: number): ExportError {
  return new ExportError(
    "row-limit",
    matching.toLocaleString("en-US") + " records match, but an export can contain at most " + limit.toLocaleString("en-US") +
      ". Refine the filters and try again.",
    { matching, limit },
  );
}

/** The selected rows, holding only the requested columns. */
export interface ExportSelection {
  columns: ${ExportColumn}[];
  rows: Record<string, unknown>[];
}
`;

export default writeExportRequest;
