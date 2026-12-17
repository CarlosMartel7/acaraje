import { code, imp } from "ts-poet";

const fs = imp("fs=fs");
const path = imp("path=path");
const savedExposure = imp("savedExposure=@/acaraje.views.json");

/** The project file holding the panel pages removed from Database Views. */
export const VIEW_EXPOSURE_FILE = "acaraje.views.json";

/** What a new panel starts with: every view's page shown. */
export const DEFAULT_VIEW_EXPOSURE = `${JSON.stringify({ removed: [] }, null, 2)}\n`;

/**
 * lib/views/exposure.ts: which views' pages were removed from the panel. Removing a page hides the
 * view from Database Views, its page, its API reads and its export; the database view is untouched.
 *
 * The choices live in acaraje.views.json, in the project root, keyed by view id. The CLI never
 * rewrites it, so they survive every synchronization, and a view dropped and later recreated under
 * the same name stays removed. A deployed panel reads the file it was built with (a static import,
 * so it is always bundled) and can't change it; a panel started with next dev reads the file on each
 * request and is the only one that may change it.
 */
export const writeViewExposure = () => code`
/** Whether this server may manage the panel's views: only one started with next dev. */
export function localPanel(): boolean {
  return process.env.NODE_ENV === "development" && (process.env.ACARAJE_DEV_TOOLS ?? "true") === "true";
}

function filePath(): string {
  return ${path}.join(process.cwd(), "${VIEW_EXPOSURE_FILE}");
}

/** The removed ids a file holds, or why it can't be used. */
function parse(value: unknown): { ok: true; removed: string[] } | { ok: false; error: string } {
  const removed = (value as { removed?: unknown } | null)?.removed;
  if (!Array.isArray(removed) || !removed.every((id) => typeof id === "string")) {
    return { ok: false, error: "${VIEW_EXPOSURE_FILE} must hold { \\"removed\\": [view ids] }" };
  }
  return { ok: true, removed: [...new Set(removed)].sort() };
}

/**
 * The ids of the views whose pages were removed, or null when the file doesn't hold a list of ids:
 * then every view is hidden rather than showing removed ones, and the page explains it (see
 * exposureProblem). A file that isn't JSON at all stops the panel from compiling.
 */
export function removedViewIds(): Set<string> | null {
  const read = readExposure();
  return read.ok ? new Set(read.removed) : null;
}

function readExposure(): { ok: true; removed: string[] } | { ok: false; error: string } {
  if (!localPanel()) return parse(${savedExposure});
  try {
    return parse(JSON.parse(${fs}.readFileSync(filePath(), "utf-8")));
  } catch (error) {
    return { ok: false, error: "${VIEW_EXPOSURE_FILE} couldn't be read: " + (error instanceof Error ? error.message : String(error)) };
  }
}

/** Why the removed pages can't be told apart, or null. */
export function exposureProblem(): string | null {
  const read = readExposure();
  return read.ok ? null : read.error;
}

/** Whether a view's page is shown in the panel. */
export function viewExposed(id: string): boolean {
  return removedViewIds()?.has(id) === false;
}

/**
 * Removes a view's page from the panel, or restores it. Only a local panel may; the file is replaced
 * in one step (written next to it, then renamed), so a failed write leaves the previous choices.
 */
export function setViewExposed(id: string, exposed: boolean): { ok: true; removed: string[] } | { ok: false; status: 403 | 500; error: string } {
  if (!localPanel()) return { ok: false, status: 403, error: "Database Views pages can only be removed or restored in a panel started with next dev." };
  const read = readExposure();
  if (!read.ok) return { ok: false, status: 500, error: read.error };
  const removed = new Set(read.removed);
  if (exposed) removed.delete(id);
  else removed.add(id);
  const next = { removed: [...removed].sort() };
  const target = filePath();
  const temporary = target + "." + process.pid + ".tmp";
  try {
    ${fs}.writeFileSync(temporary, JSON.stringify(next, null, 2) + "\\n", "utf-8");
    ${fs}.renameSync(temporary, target);
  } catch (error) {
    ${fs}.rmSync(temporary, { force: true });
    return { ok: false, status: 500, error: "${VIEW_EXPOSURE_FILE} couldn't be saved: " + (error instanceof Error ? error.message : String(error)) };
  }
  return { ok: true, removed: next.removed };
}
`;

export default writeViewExposure;
