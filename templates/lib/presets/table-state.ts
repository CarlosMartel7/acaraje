import { code, imp } from "ts-poet";

const toFilterGroup = imp("toFilterGroup@@/lib/crud/resolve-filters");
const emptyFilterGroup = imp("emptyFilterGroup@@/lib/crud/resolve-filters");
const DEFAULT_PAGE_SIZE = imp("DEFAULT_PAGE_SIZE@@/lib/crud/page-size");
const pageSizeOptionOf = imp("pageSizeOptionOf@@/lib/crud/page-size");
const PresetColumn = imp("t:PresetColumn@@/lib/presets/contract");
const PresetSettings = imp("t:PresetSettings@@/lib/presets/contract");
const MAX_PRESET_SEARCH_LENGTH = imp("MAX_PRESET_SEARCH_LENGTH@@/lib/presets/contract");
const PresetSource = imp("t:PresetSource@@/lib/presets/sources");
const defaultColumns = imp("defaultColumns@@/lib/presets/sources");
const visibleColumnKeys = imp("visibleColumnKeys@@/lib/presets/sources");

/**
 * lib/presets/table-state.ts: a table's settings as its address holds them, so a configured table
 * can be reloaded, shared and navigated back to, and every control (search, filters, sorting,
 * columns, page size, the applied preset) changes one place. Pure; the model tables and the
 * Database View pages read and write their addresses through it.
 *
 * Parameters: page, search, filters (JSON), sortField and sortOrder, columns (a JSON array of the
 * shown column keys in order, absent for the default columns), pageSize (absent for the default)
 * and preset (the applied preset's id).
 */
export const writeTableState = () => code`
/** What a table's address holds. */
export interface TableAddress {
  page: number;
  settings: ${PresetSettings};
  /** The applied preset, or null. */
  presetId: string | null;
}

function parseFilters(raw: string | null): Crud.FilterGroup {
  if (!raw) return ${emptyFilterGroup}();
  try {
    // Addresses from before filter groups hold a flat array, which becomes an AND group.
    return ${toFilterGroup}(JSON.parse(raw));
  } catch {
    return ${emptyFilterGroup}();
  }
}

/**
 * The columns an address shows: the listed keys the source has, in that order, then every other
 * column hidden in the source's order. No list, or none of its keys left, means the defaults.
 */
export function columnsFromParam(raw: string | null, source: ${PresetSource}): ${PresetColumn}[] {
  let keys: unknown = null;
  try {
    keys = raw ? JSON.parse(raw) : null;
  } catch {
    keys = null;
  }
  const known = new Set(source.columns.map((column) => column.key));
  const shown: string[] = [];
  if (Array.isArray(keys)) {
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (typeof key === "string" && known.has(key) && shown.indexOf(key) === -1) shown.push(key);
    }
  }
  return shown.length === 0 ? ${defaultColumns}(source) : arrangeColumns(shown, source);
}

/** The source's columns with \`shown\` first, in that order, and the rest hidden in source order. */
export function arrangeColumns(shown: string[], source: ${PresetSource}): ${PresetColumn}[] {
  const rest = source.columns.filter((column) => shown.indexOf(column.key) === -1).map((column) => ({ key: column.key, visible: false }));
  return [...shown.map((key) => ({ key, visible: true })), ...rest];
}

/** Whether columns show what the source shows by default, in its order. */
export function isDefaultColumns(columns: ${PresetColumn}[], source: ${PresetSource}): boolean {
  return ${visibleColumnKeys}(columns).join("\\u0000") === ${visibleColumnKeys}(${defaultColumns}(source)).join("\\u0000");
}

/**
 * Reads a table's address. \`source\` gives its columns (none while it is unknown, so the rows can
 * load before the metadata); search longer than a preset may hold is cut.
 */
export function readTableAddress(params: { get(name: string): string | null }, source: ${PresetSource} | null): TableAddress {
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  return {
    page,
    settings: {
      search: (params.get("search") ?? "").slice(0, ${MAX_PRESET_SEARCH_LENGTH}),
      filters: parseFilters(params.get("filters")),
      sortField: params.get("sortField") ?? "",
      sortOrder: params.get("sortOrder") === "asc" ? "asc" : "desc",
      columns: source ? columnsFromParam(params.get("columns"), source) : [],
      pageSize: ${pageSizeOptionOf}(params.get("pageSize")),
    },
    presetId: params.get("preset") || null,
  };
}

/**
 * The query string of a table's address; defaults are left out. While the source is unknown its
 * columns can't be told from the defaults, so \`keptColumns\` (the address's own parameter) stays.
 */
export function tableAddressQuery(address: TableAddress, source: ${PresetSource} | null, keptColumns: string | null = null): string {
  const { settings } = address;
  const query = new URLSearchParams();
  query.set("page", String(address.page));
  if (settings.search) query.set("search", settings.search);
  // Unfinished conditions stay, so the filter controls keep showing them.
  if (settings.filters.children.length > 0) query.set("filters", JSON.stringify(settings.filters));
  if (settings.sortField) {
    query.set("sortField", settings.sortField);
    query.set("sortOrder", settings.sortOrder);
  }
  if (!source) {
    if (keptColumns) query.set("columns", keptColumns);
  } else if (!isDefaultColumns(settings.columns, source)) {
    query.set("columns", JSON.stringify(${visibleColumnKeys}(settings.columns)));
  }
  if (settings.pageSize !== ${DEFAULT_PAGE_SIZE}) query.set("pageSize", String(settings.pageSize));
  if (address.presetId) query.set("preset", address.presetId);
  return query.toString();
}
`;

export default writeTableState;
