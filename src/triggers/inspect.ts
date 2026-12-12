import path from "path";

import { TRIGGERS_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-triggers";
import { readEnvFile } from "../auth/foundation";
import { ProjectScriptOptions, runProjectScript } from "../shared/project-script";
import { normalizeCatalog } from "./catalog";
import { readParsedTriggers, writeParsedTriggersFile } from "./parsed-triggers";

export const TRIGGERS_SCRIPT = path.join("scripts", "acaraje-triggers.ts");

type ScriptResult = { ok: true; dialect: string; rows: unknown[] } | { ok: false; error: string };

export type InspectionResult = { ok: true; catalog: Triggers.Catalog } | { ok: false; error: string };

// The database URL as the project's .env writes it, with or without quotes.
function databaseUrls(baseDir: string): string[] {
  const raw = readEnvFile(baseDir).DATABASE_URL;
  if (!raw) return [];
  const unquoted = raw.replace(/^(["'])(.*)\1$/, "$2");
  return [...new Set([raw, unquoted])].filter((value) => value.length > 0);
}

// The script already redacts its own errors; this also covers a crash whose raw output (a stack
// trace, a driver message) is all the CLI has.
export function redactCredentials(message: string, baseDir: string = process.cwd()): string {
  let result = message;
  for (const url of databaseUrls(baseDir)) result = result.split(url).join("[DATABASE_URL]");
  return result.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, "$1[redacted]@");
}

// Reads the installed triggers through the project's scripts/acaraje-triggers.ts. Nothing is
// written to the database or the project.
export function inspectTriggerCatalog(dialect: Triggers.Dialect, options: ProjectScriptOptions = {}): InspectionResult {
  const baseDir = options.baseDir ?? process.cwd();
  const result = runProjectScript<ScriptResult>(TRIGGERS_SCRIPT, TRIGGERS_SCRIPT_RESULT_MARKER, "inspect", options);
  if (!result.ok) return { ok: false, error: redactCredentials(result.error, baseDir) };
  if (result.dialect !== dialect) {
    return { ok: false, error: `${TRIGGERS_SCRIPT} inspected a ${result.dialect} database, but the panel uses ${dialect}; regenerate the script.` };
  }
  if (!Array.isArray(result.rows)) return { ok: false, error: `${TRIGGERS_SCRIPT} returned no catalog rows.` };
  return { ok: true, catalog: normalizeCatalog(dialect, result.rows) };
}

export type RefreshResult =
  | { ok: true; catalog: Triggers.Catalog }
  // The last verified state stays in lib/parsed-triggers.ts when there is one.
  | { ok: false; error: string; kept: { status: "verified"; inspectedAt: string } | { status: "unavailable" } };

// Inspects the catalog and records it in lib/parsed-triggers.ts. A failed inspection never replaces
// a verified file; without one, the file says why the triggers are unavailable.
export function refreshParsedTriggers(
  dialect: Triggers.Dialect,
  { now = () => new Date(), ...options }: ProjectScriptOptions & { now?: () => Date } = {},
): RefreshResult {
  const baseDir = options.baseDir ?? process.cwd();
  const inspection = inspectTriggerCatalog(dialect, options);
  if (inspection.ok) {
    writeParsedTriggersFile({ status: "verified", inspectedAt: now().toISOString(), catalog: inspection.catalog }, baseDir);
    return inspection;
  }

  const existing = readParsedTriggers(baseDir);
  if (existing?.status === "verified") {
    return { ok: false, error: inspection.error, kept: { status: "verified", inspectedAt: existing.inspectedAt } };
  }
  writeParsedTriggersFile({ status: "unavailable", reason: inspection.error }, baseDir);
  return { ok: false, error: inspection.error, kept: { status: "unavailable" } };
}
