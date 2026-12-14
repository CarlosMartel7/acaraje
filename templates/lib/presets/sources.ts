import { code, imp } from "ts-poet";

const FilterSchema = imp("t:FilterSchema@@/lib/crud/resolve-filters");
const findModelConfig = imp("findModelConfig@@/lib/crud/resolve-filters");
const resolveListQuery = imp("resolveListQuery@@/lib/crud/resolve-filters");
const completeFilters = imp("completeFilters@@/lib/crud/resolve-filters");
const emptyFilterGroup = imp("emptyFilterGroup@@/lib/crud/resolve-filters");
const ExportSchema = imp("t:ExportSchema@@/lib/export/columns");
const findExportSource = imp("findExportSource@@/lib/export/columns");
const viewFilterSchema = imp("viewFilterSchema@@/lib/views/filters");
const DEFAULT_PAGE_SIZE = imp("DEFAULT_PAGE_SIZE@@/lib/crud/page-size");
const modelSourceKey = imp("modelSourceKey@@/lib/presets/contract");
const viewSourceKey = imp("viewSourceKey@@/lib/presets/contract");
const PresetColumn = imp("t:PresetColumn@@/lib/presets/contract");
const PresetSettings = imp("t:PresetSettings@@/lib/presets/contract");
const PresetSourceKey = imp("t:PresetSourceKey@@/lib/presets/contract");

/**
 * lib/presets/sources.ts: the tables presets apply to, described from the panel's own metadata
 * (never from returned rows, so a table with no results has its full columns), and whether a saved
 * preset still fits one. Pure: the server checks presets it is asked to save, the tables check the
 * presets they apply, with the same rules.
 *
 * A preset is never changed by checking it. When some of its settings no longer fit (a column or
 * relation gone, a filter or sort its field no longer supports), the check lists each one and
 * offers corrected settings, which the admin reviews before applying: silently dropping a filter
 * would show and export more rows than the preset was meant to.
 */
export const writePresetSources = () => code`
/** A column a source's table can show, in its default order. */
export interface PresetSourceColumn {
  key: string;
  label: string;
  /** Whether the table shows it before anything is configured. */
  defaultVisible: boolean;
}

/** A table presets can be saved for: a model's table or a Database View. */
export interface PresetSource {
  key: ${PresetSourceKey};
  kind: "model" | "view";
  /** The model name or the view id. */
  name: string;
  label: string;
  columns: PresetSourceColumn[];
  /** The rules the source's list endpoint validates filters and sorting with. */
  filterSchema: ${FilterSchema};
  /** The source's entry in filterSchema. */
  filterModel: string;
  /** Whether the free-text search matches anything (a source with no text column has no search). */
  searchable: boolean;
}

/**
 * A model's table as presets see it: its export columns (lib/export/columns.ts), which are the
 * columns the table shows, with the same default visibility. null for an unknown model.
 */
export function modelPresetSource(filterSchema: ${FilterSchema}, exportSchema: ${ExportSchema}, model: string): PresetSource | null {
  const found = ${findModelConfig}(filterSchema, model);
  const exported = found ? ${findExportSource}(exportSchema, found.name) : null;
  if (!found || !exported) return null;
  return {
    key: ${modelSourceKey}(found.name),
    kind: "model",
    name: found.name,
    label: found.name,
    columns: exported.columns.map((column) => ({ key: column.key, label: column.label, defaultVisible: column.visible })),
    filterSchema,
    filterModel: found.name,
    searchable: found.config.searchFields.length > 0,
  };
}

/** A Database View's table: every verified column, all shown by default, in the view's order. */
export function viewPresetSource(view: Views.Summary): PresetSource {
  const filterSchema = ${viewFilterSchema}(view);
  return {
    key: ${viewSourceKey}(view.id),
    kind: "view",
    name: view.id,
    label: view.schema === null ? view.name : view.schema + "." + view.name,
    columns: view.columns.map((column) => ({ key: column.name, label: column.name, defaultVisible: true })),
    filterSchema,
    filterModel: view.id,
    searchable: filterSchema.models[view.id].searchFields.length > 0,
  };
}

/** The columns a table starts with: every column in default order, with its default visibility. */
export function defaultColumns(source: PresetSource): ${PresetColumn}[] {
  return source.columns.map((column) => ({ key: column.key, visible: column.defaultVisible }));
}

/** How a table opens: no search, filters or sort, its default columns and page size. */
export function defaultSettings(source: PresetSource): ${PresetSettings} {
  return {
    search: "",
    filters: ${emptyFilterGroup}(),
    sortField: "",
    sortOrder: "desc",
    columns: defaultColumns(source),
    pageSize: ${DEFAULT_PAGE_SIZE},
  };
}

/** The keys of the shown columns, in display order. */
export function visibleColumnKeys(columns: ${PresetColumn}[]): string[] {
  return columns.filter((column) => column.visible).map((column) => column.key);
}

/** One setting of a preset that no longer fits its source. */
export interface PresetIssue {
  kind: "column" | "filter" | "sort";
  message: string;
}

export interface PresetCheck {
  /** Empty when the preset applies as saved. */
  issues: PresetIssue[];
  /**
   * The settings to apply: the saved ones when there are no issues, otherwise the saved ones
   * without what no longer fits (for review). Columns the source gained since are added, hidden.
   */
  settings: ${PresetSettings};
}

function columnLabel(source: PresetSource, key: string): string {
  return source.columns.find((column) => column.key === key)?.label ?? key;
}

/**
 * The saved columns against the source's current ones: columns it no longer has are left out (one
 * issue each), columns it gained are added at the end, hidden, so a preset keeps showing what it
 * showed. If no saved column is left to show, the source's default columns are shown instead.
 */
function checkColumns(saved: ${PresetColumn}[], source: PresetSource, issues: PresetIssue[]): ${PresetColumn}[] {
  const current = new Set(source.columns.map((column) => column.key));
  const kept = saved.filter((column) => {
    if (current.has(column.key)) return true;
    issues.push({ kind: "column", message: 'The column "' + column.key + '" is no longer in ' + source.label + "." });
    return false;
  });
  const listed = new Set(kept.map((column) => column.key));
  const columns = [...kept, ...source.columns.filter((column) => !listed.has(column.key)).map((column) => ({ key: column.key, visible: false }))];
  if (columns.length > 0 && !columns.some((column) => column.visible)) {
    if (saved.some((column) => column.visible)) {
      issues.push({ kind: "column", message: "None of the columns this preset shows is left; the table's default columns are shown instead." });
    }
    const defaults = new Set(visibleColumnKeys(defaultColumns(source)));
    return columns.map((column) => ({ ...column, visible: defaults.has(column.key) }));
  }
  return columns;
}

/** Why one condition or relation can't be used on \`model\`, or null when it can. */
function nodeProblem(source: PresetSource, model: string, node: Crud.FilterNode): string | null {
  const probe = ${resolveListQuery}({ filters: { type: "group", combinator: "and", children: [node] } }, source.filterSchema, model);
  return probe.ok ? null : probe.error;
}

/**
 * The filter tree without the conditions and relations the source no longer supports, each one
 * reported. A relation that can't be followed is left out with everything under it.
 */
function checkFilters(filters: Crud.FilterGroup, source: PresetSource, issues: PresetIssue[]): Crud.FilterGroup {
  const repairGroup = (group: Crud.FilterGroup, model: string): Crud.FilterGroup => {
    const children = group.children.flatMap((child): Crud.FilterNode[] => {
      if (child.type === "group") return [repairGroup(child, model)];
      if (child.type === "relation") {
        const relation = Object.prototype.hasOwnProperty.call(source.filterSchema.models[model]?.relations ?? {}, child.relation)
          ? source.filterSchema.models[model].relations[child.relation]
          : null;
        if (!relation) {
          issues.push({ kind: "filter", message: 'The filter on the relation "' + child.relation + '" can no longer be applied: ' + model + " has no such relation." });
          return [];
        }
        return [child.where ? { ...child, where: repairGroup(child.where, relation.target) } : child];
      }
      // A condition still waiting for a value is no filter yet.
      if (child.value === "") return [child];
      const problem = nodeProblem(source, model, child);
      if (!problem) return [child];
      issues.push({ kind: "filter", message: 'The filter on "' + child.field + '" can no longer be applied: ' + problem + "." });
      return [];
    });
    return { ...group, children };
  };
  const repaired = repairGroup(filters, source.filterModel);
  const whole = ${resolveListQuery}({ filters: repaired }, source.filterSchema, source.filterModel);
  if (!whole.ok) {
    issues.push({ kind: "filter", message: "The preset's filters can no longer be applied: " + whole.error + "." });
    return ${emptyFilterGroup}();
  }
  return ${completeFilters}(repaired) ?? ${emptyFilterGroup}();
}

/**
 * Checks saved settings against the source's current metadata. Nothing is fixed silently: every
 * column, filter or sort that no longer fits is an issue, and the corrected settings are only a
 * proposal for the admin to review and apply.
 */
export function checkPresetSettings(saved: ${PresetSettings}, source: PresetSource): PresetCheck {
  const issues: PresetIssue[] = [];
  const columns = checkColumns(saved.columns, source, issues);
  const filters = checkFilters(saved.filters, source, issues);
  let sortField = saved.sortField;
  if (sortField && !Object.prototype.hasOwnProperty.call(source.filterSchema.models[source.filterModel]?.fieldKinds ?? {}, sortField)) {
    issues.push({ kind: "sort", message: 'Sorting by "' + columnLabel(source, sortField) + '" is no longer possible; the default order is used.' });
    sortField = "";
  }
  return { issues, settings: { ...saved, columns, filters, sortField } };
}

/**
 * Settings as compared: filters without unfinished conditions, no sort order without a sort field,
 * and only the shown columns in their order (hidden columns change nothing on screen).
 */
function canonical(settings: ${PresetSettings}) {
  return {
    search: settings.search,
    filters: ${completeFilters}(settings.filters),
    sortField: settings.sortField,
    sortOrder: settings.sortField ? settings.sortOrder : "desc",
    columns: visibleColumnKeys(settings.columns),
    pageSize: settings.pageSize,
  };
}

/** Whether two settings show the same table: what marks an applied preset as modified. */
export function sameSettings(a: ${PresetSettings}, b: ${PresetSettings}): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}
`;

export default writePresetSources;
