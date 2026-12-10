import { code, imp } from "ts-poet";

const FilterSchema = imp("t:FilterSchema@@/lib/crud/resolve-filters");
const ModelFilterConfig = imp("t:ModelFilterConfig@@/lib/crud/resolve-filters");
const ResolvedSort = imp("t:ResolvedSort@@/lib/crud/resolve-filters");

/**
 * lib/views/filters.ts: the list rules of one view, in the shape lib/crud/resolve-filters.ts
 * validates against, and the order its rows are read in. Pure, so the server (lib/views/read.ts)
 * and the page's filter controls derive the same rules from the same column kinds.
 */
export const writeViewFilters = () => code`
/**
 * A view's filter and sort rules: its columns with a kind, searched when they hold text. A view
 * has no relations, no key to break ties with and no default sort (see viewOrdering).
 */
export function viewFilterConfig(view: Views.Summary): ${ModelFilterConfig} {
  const fieldKinds: ${ModelFilterConfig}["fieldKinds"] = {};
  for (const column of view.columns) if (column.kind) fieldKinds[column.name] = column.kind;
  return {
    fieldKinds,
    enumValues: {},
    relations: {},
    searchFields: view.columns.filter((column) => column.kind === "string").map((column) => column.name),
    defaultSort: null,
    tieBreaker: null,
  };
}

/** The view's rules as a FilterSchema whose one entry is named by the view's id. */
export function viewFilterSchema(view: Views.Summary): ${FilterSchema} {
  return { models: { [view.id]: viewFilterConfig(view) } };
}

/**
 * The order a page of the view is read in. A view row has no key, so after the requested sort
 * every other sortable column follows, in output order: rows then keep one order from page to page
 * unless they are equal in every sortable column (complete: false when a column can't be sorted).
 * Pages are still read with OFFSET, so rows that change between two reads may repeat or be skipped.
 */
export function viewOrdering(view: Views.Summary, sort: ${ResolvedSort} | null): { orderBy: ${ResolvedSort}[]; ordering: Views.Ordering } {
  const orderBy: ${ResolvedSort}[] = sort ? [sort] : [];
  for (const column of view.columns) {
    if (column.kind && column.name !== sort?.field) orderBy.push({ field: column.name, order: "asc" });
  }
  return {
    orderBy,
    ordering: {
      columns: orderBy.map((entry) => entry.field),
      complete: view.columns.length > 0 && view.columns.every((column) => column.kind !== null),
    },
  };
}
`;

export default writeViewFilters;
