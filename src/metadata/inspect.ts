import fs from "fs";
import path from "path";

import writeCatalogScript, { CATALOG_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-catalog";
import { readEnvFile } from "../auth/foundation";
import { ProjectScriptOptions, runProjectScript } from "../shared/project-script";
import { QueryResults, normalizeCatalog } from "./catalog";

export { catalogDialect } from "./dialect";

export const CATALOG_SCRIPT = path.join("scripts", "acaraje-catalog.ts");

type ScriptResult = { ok: true; dialect: string; results: QueryResults } | { ok: false; error: string };

export type CatalogInspection = { ok: true; catalog: SchemaMetadata.Catalog } | { ok: false; error: string };

/** Writes scripts/acaraje-catalog.ts, which the CLI runs once the project's dependencies are installed. */
export function writeCatalogScriptFile(dialect: SchemaMetadata.Dialect, orm: "prisma" | "pure-sql", baseDir: string = process.cwd()): void {
  const script = path.join(baseDir, CATALOG_SCRIPT);
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, writeCatalogScript(dialect, orm).toString());
}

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

/**
 * Reads the installed schema and routines through the project's scripts/acaraje-catalog.ts.
 * Nothing is written to the database or the project.
 */
export function inspectCatalog(
  dialect: SchemaMetadata.Dialect,
  { script = CATALOG_SCRIPT, ...options }: ProjectScriptOptions & { script?: string } = {},
): CatalogInspection {
  const baseDir = options.baseDir ?? process.cwd();
  // `script` is relative to the project; update-schema runs the staged copy, so a panel generated
  // before the script existed is inspected too. Either way it runs from the project folder, with the
  // project's .env, tsconfig paths and database client.
  const result = runProjectScript<ScriptResult>(script, CATALOG_SCRIPT_RESULT_MARKER, "inspect", options);
  if (!result.ok) return { ok: false, error: redactCredentials(result.error, baseDir) };
  if (result.dialect !== dialect) {
    return { ok: false, error: `${script} inspected a ${result.dialect} database, but the panel uses ${dialect}; regenerate the script.` };
  }
  if (!result.results || typeof result.results !== "object") return { ok: false, error: `${script} returned no catalog results.` };
  const normalized = normalizeCatalog(dialect, result.results);
  return normalized.ok ? normalized : { ok: false, error: redactCredentials(normalized.error, baseDir) };
}
