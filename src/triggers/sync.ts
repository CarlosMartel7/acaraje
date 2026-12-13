import { ProjectScriptOptions } from "../shared/project-script";
import { readParsedTriggers } from "./parsed-triggers";
import { RefreshResult, refreshParsedTriggers } from "./inspect";

// `acaraje triggers sync`: after trigger SQL was changed outside the panel (a migration of the
// project's own, a statement run by hand), read the catalog again so the panel shows what is
// installed, and say what changed since the last verified read. Reading only: nothing is written
// to the database, and a failed read keeps the last verified state.

export type CatalogChanges = {
  added: string[];
  changed: string[];
  removed: string[];
  /** Triggers the catalog shows only in part (their definition or events can't be read). */
  incomplete: string[];
};

const describe = (trigger: Triggers.InstalledTrigger) => `${trigger.name} on ${trigger.schema ? `${trigger.schema}.` : ""}${trigger.table}`;

// What the panel shows of a trigger; any difference is a change worth reporting.
const fingerprint = (trigger: Triggers.InstalledTrigger) =>
  JSON.stringify([
    trigger.timing,
    [...trigger.events].sort(),
    trigger.level,
    trigger.enabled,
    trigger.definition,
    trigger.function?.definition ?? null,
    trigger.ownership,
    [...trigger.missing].sort(),
  ]);

/** The differences between two catalogs, by trigger identity, each list in name order. */
export function catalogChanges(previous: Triggers.Catalog | null, next: Triggers.Catalog): CatalogChanges {
  const before = new Map((previous?.triggers ?? []).map((trigger) => [trigger.id, trigger]));
  const after = new Map(next.triggers.map((trigger) => [trigger.id, trigger]));
  const sorted = (triggers: Triggers.InstalledTrigger[]) => triggers.map(describe).sort();
  return {
    added: sorted(next.triggers.filter((trigger) => !before.has(trigger.id))),
    changed: sorted(next.triggers.filter((trigger) => before.has(trigger.id) && fingerprint(before.get(trigger.id)!) !== fingerprint(trigger))),
    removed: sorted([...before.values()].filter((trigger) => !after.has(trigger.id))),
    incomplete: sorted(next.triggers.filter((trigger) => trigger.missing.length > 0)),
  };
}

export type SyncResult =
  | { ok: true; previous: { inspectedAt: string } | null; changes: CatalogChanges; catalog: Triggers.Catalog }
  | { ok: false; error: string; kept: Extract<RefreshResult, { ok: false }>["kept"] };

export function syncTriggers(dialect: Triggers.Dialect, options: ProjectScriptOptions & { now?: () => Date } = {}): SyncResult {
  const existing = readParsedTriggers(options.baseDir ?? process.cwd());
  const previous = existing?.status === "verified" ? existing : null;
  const refreshed = refreshParsedTriggers(dialect, options);
  if (!refreshed.ok) return refreshed;
  return {
    ok: true,
    previous: previous && { inspectedAt: previous.inspectedAt },
    changes: catalogChanges(previous?.catalog ?? null, refreshed.catalog),
    catalog: refreshed.catalog,
  };
}
