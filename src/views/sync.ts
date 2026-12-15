import { inspectCatalog } from "../metadata/inspect";
import { readMetadataSet } from "../metadata/metadata-files";
import { ProjectScriptOptions } from "../shared/project-script";
import { publishVerifiedViews } from "./parsed-views";

// `acaraje views sync`: after view SQL changed outside the panel's SQL manager (a migration of the
// project's own, a statement run by hand), read the catalog again so Database Views shows what is
// installed, and say what changed since the last verified read. Only lib/parsed-views.ts is
// replaced; the pages, the sidebar and the endpoints read it at runtime, so nothing is regenerated.
// acaraje.views.json (the removed pages) is never touched. Nothing is written to the database, and
// a failed read (or one that couldn't list the views) keeps the last verified state.

export type ViewChanges = { added: string[]; changed: string[]; removed: string[] };

const label = (view: SchemaMetadata.View) => (view.schema ? `${view.schema}.${view.name}` : view.name);

// What the panel knows of a view (settings included: a trigger added on it is a change); any
// difference is a change worth reporting. A rename is a removal
// and an addition: a view's identity is its schema and name.
const fingerprint = (view: SchemaMetadata.View) => JSON.stringify([view.columns, view.definition, view.dependsOn, view.settings]);

/** The differences between two view lists, by view id, each list in name order. */
export function viewChanges(previous: SchemaMetadata.View[] | null, next: SchemaMetadata.View[]): ViewChanges {
  const before = new Map((previous ?? []).map((view) => [view.id, view]));
  const after = new Map(next.map((view) => [view.id, view]));
  const sorted = (views: SchemaMetadata.View[]) => views.map(label).sort();
  return {
    added: sorted(next.filter((view) => !before.has(view.id))),
    changed: sorted(next.filter((view) => before.has(view.id) && fingerprint(before.get(view.id)!) !== fingerprint(view))),
    removed: sorted([...before.values()].filter((view) => !after.has(view.id))),
  };
}

/** Why a catalog read that doesn't list the views (catalog.views is null) can't replace the verified ones. */
export function unreadableViews(catalog: SchemaMetadata.Catalog): string {
  const reason = catalog.unavailable.find((entry) => entry.section === "views")?.reason ?? "the catalog didn't list them";
  return `The views couldn't be read: ${reason}`;
}

/** The verified views lib/parsed-views.ts records now, which a failed or incomplete read keeps. */
export function keptViews(baseDir: string): { status: "verified"; verifiedAt: string } | { status: "unavailable" } {
  const existing = readMetadataSet(baseDir).views;
  return existing?.status === "verified" && existing.views !== null ? { status: "verified", verifiedAt: existing.verifiedAt } : { status: "unavailable" };
}

export type ViewSyncResult =
  | { ok: true; previous: { verifiedAt: string } | null; changes: ViewChanges; views: SchemaMetadata.View[] }
  | { ok: false; error: string; kept: { status: "verified"; verifiedAt: string } | { status: "unavailable" } };

export function syncViews(
  dialect: SchemaMetadata.Dialect,
  { now = () => new Date(), catalogScript, ...options }: ProjectScriptOptions & { now?: () => Date; catalogScript?: string } = {},
): ViewSyncResult {
  const baseDir = options.baseDir ?? process.cwd();
  const existing = readMetadataSet(baseDir).views;
  const previous = existing?.status === "verified" && existing.views !== null ? { verifiedAt: existing.verifiedAt, views: existing.views } : null;
  const kept = keptViews(baseDir);

  const inspection = inspectCatalog(dialect, catalogScript ? { ...options, script: catalogScript } : options);
  if (!inspection.ok) return { ok: false, error: inspection.error, kept };
  const { catalog } = inspection;
  if (catalog.views === null) return { ok: false, error: unreadableViews(catalog), kept };

  const published = publishVerifiedViews(catalog, { baseDir, now: now() });
  if (!published.ok) return { ok: false, error: published.error, kept };
  return { ok: true, previous: previous && { verifiedAt: previous.verifiedAt }, changes: viewChanges(previous?.views ?? null, catalog.views), views: catalog.views };
}
