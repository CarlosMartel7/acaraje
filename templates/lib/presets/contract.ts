import { code, imp } from "ts-poet";

const MAX_FILTER_DEPTH = imp("MAX_FILTER_DEPTH@@/lib/crud/resolve-filters");
const MAX_FILTER_NODES = imp("MAX_FILTER_NODES@@/lib/crud/resolve-filters");
const completeFilters = imp("completeFilters@@/lib/crud/resolve-filters");
const emptyFilterGroup = imp("emptyFilterGroup@@/lib/crud/resolve-filters");
const isPageSizeOption = imp("isPageSizeOption@@/lib/crud/page-size");
const PAGE_SIZE_OPTIONS = imp("PAGE_SIZE_OPTIONS@@/lib/crud/page-size");
const PageSizeOption = imp("t:PageSizeOption@@/lib/crud/page-size");

/**
 * lib/presets/contract.ts: the shape of Saved Table Presets. One versioned JSON document per
 * installation holds every shared preset; each preset belongs to one source (a model's table or a
 * Database View) through its source key, and holds the table settings it restores. Pure, so the
 * server (which validates every document it reads and writes) and the tables (which apply presets)
 * share one definition. Whether a preset still fits its source's current columns and filters is
 * lib/presets/sources.ts's job: this file only checks shapes.
 */
export const writePresetContract = () => code`
/** The document format this panel reads and writes. Any other version is preserved, never rewritten. */
export const PRESET_FORMAT_VERSION = 1;

export const MAX_PRESET_NAME_LENGTH = 80;
export const MAX_PRESET_SEARCH_LENGTH = 500;
/** More columns than any table offers: a bound on what one preset may list. */
export const MAX_PRESET_COLUMNS = 1000;

/**
 * Which table a preset belongs to: "model:<Model>" for a model's table, "view:<view id>" for a
 * Database View. A source renamed in the schema or the database gets a new key, so its presets stay
 * under the old one: they are kept, and never moved to the new name on their own.
 */
export type PresetSourceKey = string;

export function modelSourceKey(model: string): PresetSourceKey {
  return "model:" + model;
}

export function viewSourceKey(viewId: string): PresetSourceKey {
  return "view:" + viewId;
}

export function parseSourceKey(key: string): { kind: "model" | "view"; name: string } | null {
  const match = /^(model|view):([\\s\\S]+)$/.exec(key);
  return match ? { kind: match[1] as "model" | "view", name: match[2] } : null;
}

/** A column of the table, by its canonical key (a model field or a view column), in table order. */
export interface PresetColumn {
  key: string;
  visible: boolean;
}

/** Everything a preset restores. Filters are saved without conditions still waiting for a value. */
export interface PresetSettings {
  search: string;
  filters: Crud.FilterGroup;
  /** "" keeps the table's default order. */
  sortField: string;
  sortOrder: Crud.SortOrder;
  /** Every column of the table in display order, shown or hidden. */
  columns: PresetColumn[];
  pageSize: ${PageSizeOption};
}

export interface TablePreset {
  id: string;
  source: PresetSourceKey;
  name: string;
  settings: PresetSettings;
  /** ISO instants. */
  createdAt: string;
  updatedAt: string;
}

/** The whole shared collection. An absent document is an empty one. */
export interface PresetDocument {
  version: typeof PRESET_FORMAT_VERSION;
  presets: TablePreset[];
}

export function emptyPresetDocument(): PresetDocument {
  return { version: PRESET_FORMAT_VERSION, presets: [] };
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A preset name: trimmed, not blank, at most MAX_PRESET_NAME_LENGTH characters. */
export function parsePresetName(raw: unknown): Parsed<string> {
  if (typeof raw !== "string") return { ok: false, error: "A preset name must be text" };
  const name = raw.trim();
  if (!name) return { ok: false, error: "A preset needs a name" };
  if (name.length > MAX_PRESET_NAME_LENGTH) return { ok: false, error: "A preset name can have at most " + MAX_PRESET_NAME_LENGTH + " characters" };
  return { ok: true, value: name };
}

/** How names are compared: names are unique within a source regardless of case and outer spaces. */
export function presetNameKey(name: string): string {
  return name.trim().toLowerCase();
}

/** The preset of \`source\` already named \`name\`, other than \`exceptId\`, if any. */
export function presetNamed(document: PresetDocument, source: PresetSourceKey, name: string, exceptId?: string): TablePreset | null {
  const key = presetNameKey(name);
  return document.presets.find((preset) => preset.source === source && preset.id !== exceptId && presetNameKey(preset.name) === key) ?? null;
}

const OPERATORS: readonly string[] = ["contains", "startsWith", "endsWith", "equals", "not", "gt", "gte", "lt", "lte"];

class ShapeError extends Error {}

/**
 * A copy of a filter tree holding only the keys the panel's filters have, or a ShapeError. Only the
 * shape is checked here (and the depth and size limits the list endpoints enforce); whether each
 * field, operator and value fits the source is checked against its metadata (lib/presets/sources.ts).
 */
function filterTreeOf(input: unknown): Crud.FilterGroup {
  let nodes = 0;
  const group = (value: unknown, depth: number): Crud.FilterGroup => {
    if (depth > ${MAX_FILTER_DEPTH}) throw new ShapeError("filters are nested more than " + ${MAX_FILTER_DEPTH} + " levels deep");
    if (!isObject(value) || value.type !== "group" || (value.combinator !== "and" && value.combinator !== "or") || !Array.isArray(value.children)) {
      throw new ShapeError('a filter group must be { type: "group", combinator: "and" | "or", children: [...] }');
    }
    if (value.not !== undefined && typeof value.not !== "boolean") throw new ShapeError("a filter group's not must be true or false");
    const children = value.children.map((child): Crud.FilterNode => {
      if (++nodes > ${MAX_FILTER_NODES}) throw new ShapeError("there are more than " + ${MAX_FILTER_NODES} + " filters");
      if (!isObject(child)) throw new ShapeError("a filter must be an object");
      if (child.type === "group") return group(child, depth + 1);
      if (child.type === "relation") {
        if (typeof child.relation !== "string") throw new ShapeError("a relation filter must name its relation");
        if (child.mode !== "some" && child.mode !== "every" && child.mode !== "none") {
          throw new ShapeError('a relation filter\\'s mode must be "some", "every" or "none"');
        }
        const where = child.where === undefined ? undefined : group(child.where, depth + 1);
        return { type: "relation", relation: child.relation, mode: child.mode, ...(where ? { where } : {}) };
      }
      if (child.type !== undefined && child.type !== "condition") throw new ShapeError('unknown filter type "' + String(child.type) + '"');
      if (typeof child.field !== "string" || typeof child.operator !== "string" || typeof child.value !== "string") {
        throw new ShapeError("a filter condition must be { field, operator, value } strings");
      }
      if (!OPERATORS.includes(child.operator)) throw new ShapeError('unknown filter operator "' + child.operator + '"');
      return { field: child.field, operator: child.operator as Crud.FilterOperator, value: child.value };
    });
    return { type: "group", combinator: value.combinator, ...(value.not === true ? { not: true } : {}), children };
  };
  return group(input, 0);
}

/**
 * Validates and normalizes a preset's settings: known keys only, filters without unfinished
 * conditions, a page size the tables offer, and each column listed once.
 */
export function parsePresetSettings(raw: unknown): Parsed<PresetSettings> {
  if (!isObject(raw)) return { ok: false, error: "Preset settings must be an object" };
  const { search, filters, sortField, sortOrder, columns, pageSize } = raw;
  if (typeof search !== "string" || search.length > MAX_PRESET_SEARCH_LENGTH) {
    return { ok: false, error: "A preset's search must be text of at most " + MAX_PRESET_SEARCH_LENGTH + " characters" };
  }
  let tree: Crud.FilterGroup;
  try {
    tree = filterTreeOf(filters);
  } catch (error) {
    if (error instanceof ShapeError) return { ok: false, error: "Invalid preset filters: " + error.message };
    throw error;
  }
  if (typeof sortField !== "string") return { ok: false, error: "A preset's sort field must be text" };
  if (sortOrder !== "asc" && sortOrder !== "desc") return { ok: false, error: 'A preset\\'s sort order must be "asc" or "desc"' };
  if (!${isPageSizeOption}(pageSize)) return { ok: false, error: "A preset's page size must be one of " + ${PAGE_SIZE_OPTIONS}.join(", ") };
  if (!Array.isArray(columns) || columns.length > MAX_PRESET_COLUMNS) return { ok: false, error: "A preset's columns must be a list" };
  const seen = new Set<string>();
  const parsedColumns: PresetColumn[] = [];
  for (const column of columns) {
    if (!isObject(column) || typeof column.key !== "string" || !column.key || typeof column.visible !== "boolean") {
      return { ok: false, error: "Each preset column must be { key, visible }" };
    }
    if (seen.has(column.key)) return { ok: false, error: 'The column "' + column.key + '" is listed twice' };
    seen.add(column.key);
    parsedColumns.push({ key: column.key, visible: column.visible });
  }
  return {
    ok: true,
    value: {
      search,
      filters: ${completeFilters}(tree) ?? ${emptyFilterGroup}(),
      sortField,
      sortOrder,
      columns: parsedColumns,
      pageSize,
    },
  };
}

function isInstant(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function parsePreset(raw: unknown, index: number): Parsed<TablePreset> {
  const where = "preset " + (index + 1);
  if (!isObject(raw)) return { ok: false, error: where + " must be an object" };
  if (typeof raw.id !== "string" || !raw.id) return { ok: false, error: where + " has no id" };
  if (typeof raw.source !== "string" || !parseSourceKey(raw.source)) return { ok: false, error: where + " has no valid source" };
  const name = parsePresetName(raw.name);
  if (!name.ok) return { ok: false, error: where + ": " + name.error };
  const settings = parsePresetSettings(raw.settings);
  if (!settings.ok) return { ok: false, error: where + ": " + settings.error };
  if (!isInstant(raw.createdAt) || !isInstant(raw.updatedAt)) return { ok: false, error: where + " has invalid timestamps" };
  return {
    ok: true,
    value: { id: raw.id, source: raw.source, name: name.value, settings: settings.value, createdAt: raw.createdAt, updatedAt: raw.updatedAt },
  };
}

export type DocumentProblem = "invalid" | "unsupported-version";

export type ParsedDocument = { ok: true; document: PresetDocument } | { ok: false; problem: DocumentProblem; error: string };

/**
 * Validates a stored document. A document of another version, or one that breaks the contract
 * (a malformed preset, a repeated id, two presets of one source with the same name), is refused
 * whole: the caller keeps it as it is and makes no change until it is corrected.
 */
export function parsePresetDocument(raw: unknown): ParsedDocument {
  if (!isObject(raw)) return { ok: false, problem: "invalid", error: "The preset document must be a JSON object" };
  if (raw.version !== PRESET_FORMAT_VERSION) {
    return {
      ok: false,
      problem: "unsupported-version",
      error: "The preset document has format version " + JSON.stringify(raw.version ?? null) + "; this panel reads version " + PRESET_FORMAT_VERSION,
    };
  }
  if (!Array.isArray(raw.presets)) return { ok: false, problem: "invalid", error: "The preset document has no list of presets" };
  const presets: TablePreset[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (let index = 0; index < raw.presets.length; index++) {
    const parsed = parsePreset(raw.presets[index], index);
    if (!parsed.ok) return { ok: false, problem: "invalid", error: "The preset document is invalid: " + parsed.error };
    const preset = parsed.value;
    if (ids.has(preset.id)) return { ok: false, problem: "invalid", error: 'The preset document is invalid: the id "' + preset.id + '" is used twice' };
    const nameKey = preset.source + "\\u0000" + presetNameKey(preset.name);
    if (names.has(nameKey)) {
      return { ok: false, problem: "invalid", error: 'The preset document is invalid: two presets of one table are named "' + preset.name + '"' };
    }
    ids.add(preset.id);
    names.add(nameKey);
    presets.push(preset);
  }
  return { ok: true, document: { version: PRESET_FORMAT_VERSION, presets } };
}
`;

export default writePresetContract;
