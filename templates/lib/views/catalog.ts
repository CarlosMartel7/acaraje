import { code, imp } from "ts-poet";

const parsedViews = imp("parsedViews@@/lib/parsed-views");
const getFieldKind = imp("getFieldKind@@/lib/crud/resolve-filters");
const FieldKind = imp("t:FieldKind@@/lib/crud/resolve-filters");
const VIEW_DIALECT = imp("VIEW_DIALECT@@/lib/views/database");
const VIEW_DATETIME_FILTERS = imp("VIEW_DATETIME_FILTERS@@/lib/views/database");
const localPanel = imp("localPanel@@/lib/views/exposure");
const removedViewIds = imp("removedViewIds@@/lib/views/exposure");
const exposureProblem = imp("exposureProblem@@/lib/views/exposure");

/**
 * lib/views/catalog.ts: the views the Database Views pages serve, from lib/parsed-views.ts (the last
 * verified catalog read). Server-only, and the only importer of lib/parsed-views.ts: what leaves it
 * for a page is what the page needs to show and query a view (its id, name and columns), never a
 * definition or a dependency; only the local SQL manager reads those (verifiedViews). It is also where removed pages (lib/views/exposure.ts) are left out: every page,
 * endpoint and export reaches a view through viewList or findView.
 */
export const writeViewCatalog = () => code`
const snapshot: SchemaMetadata.ViewSnapshot = ${parsedViews};

// Catalog spellings that differ from the SQL type names lib/crud/resolve-filters.ts classifies.
const TYPE_NAMES: Record<string, string> = {
  "character varying": "VARCHAR",
  "double precision": "DOUBLE",
  "timestamp without time zone": "TIMESTAMP",
  "timestamp with time zone": "TIMESTAMPTZ",
};

// Not filtered or sorted: a time of day isn't a datetime the filter bar can compare with, and
// PostgreSQL can't match a uuid with LIKE (the text search and string operators).
const UNFILTERABLE = new Set(["time", "timetz", "time without time zone", "time with time zone"]);

/** A view column's filter and sort kind, from the type the catalog reported; null when it has none. */
export function viewColumnKind(type: string | null): ${FieldKind} | null {
  if (!type) return null;
  const spelled = type.trim().toLowerCase();
  // Arrays (PostgreSQL's "integer[]") can't be compared with one value.
  if (spelled.endsWith("[]")) return null;
  const base = spelled.replace(/\\([^)]*\\)/g, " ").replace(/\\b(unsigned|zerofill)\\b/g, " ").replace(/\\s+/g, " ").trim();
  if (UNFILTERABLE.has(base) || (${VIEW_DIALECT} === "postgresql" && base === "uuid")) return null;
  const kind = ${getFieldKind}({ name: "", type: (TYPE_NAMES[base] ?? base).toUpperCase(), isList: false }, []);
  if (kind === "datetime" && !${VIEW_DATETIME_FILTERS}) return null;
  return kind;
}

function summary(view: SchemaMetadata.View): Views.Summary {
  return {
    id: view.id,
    schema: view.schema,
    name: view.name,
    columns: view.columns.map((column) => ({ name: column.name, type: column.type, kind: viewColumnKind(column.type) })),
  };
}

/**
 * The views whose pages are shown, without definitions or dependencies. A local panel also gets the
 * removed ones, to restore them; a deployed panel isn't told about them.
 */
export function viewList(): Views.ListData {
  if (snapshot.status === "unavailable") return snapshot;
  const removed = ${removedViewIds}();
  const local = ${localPanel}();
  const all = snapshot.views?.map(summary) ?? null;
  return {
    status: "verified",
    verifiedAt: snapshot.verifiedAt,
    dialect: snapshot.dialect,
    views: all && removed ? all.filter((view) => !removed.has(view.id)) : all && [],
    unavailable: snapshot.unavailable,
    manageable: local,
    removed: local && removed ? [...removed].map((id) => ({ id, view: all?.find((view) => view.id === id) ?? null })) : [],
    exposureProblem: ${exposureProblem}(),
  };
}

/**
 * One view whose page is shown (server side, with its verified columns) and what its page is sent,
 * or null: not verified, or removed from the panel.
 */
export function findView(id: string): { view: SchemaMetadata.View; summary: Views.Summary; verifiedAt: string } | null {
  if (snapshot.status === "unavailable") return null;
  if (${removedViewIds}()?.has(id) !== false) return null;
  const view = snapshot.views?.find((candidate) => candidate.id === id);
  return view ? { view, summary: summary(view), verifiedAt: snapshot.verifiedAt } : null;
}

/**
 * The whole last verified read, definitions and dependencies included, removed pages too: only for
 * the local SQL manager (lib/views/proposal-store.ts), which checks a change against every installed
 * view. null when the views weren't read.
 */
export function verifiedViews(): { verifiedAt: string; dialect: SchemaMetadata.Dialect; views: SchemaMetadata.View[] } | null {
  if (snapshot.status === "unavailable" || snapshot.views === null) return null;
  return { verifiedAt: snapshot.verifiedAt, dialect: snapshot.dialect, views: snapshot.views };
}

/** Whether the last catalog read verified a view with this id, shown or not. */
export function viewInstalled(id: string): boolean {
  return snapshot.status === "verified" && (snapshot.views?.some((view) => view.id === id) ?? false);
}
`;

export default writeViewCatalog;
