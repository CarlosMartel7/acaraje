import { registrySource } from "../registry/source";

// Puts an exported page in the project: written straight into this Whiteboard's folder through
// the browser's directory picker (Chromium-based browsers), or downloaded for manual placement.
// An existing page folder is never written over: saves to one page are serialized across tabs,
// and the page is written only into a folder that is still empty once created.
export const writeWhiteboardSave = registrySource(`
import { ROUTE_NAME_PATTERN } from "./export";

/** This Whiteboard instance: where it lives in the project, the URL it opens at, and its identifier. */
export interface WhiteboardInstance {
  /** Project-relative folder, e.g. "app/school-admin/whiteboard". */
  folder: string;
  /** e.g. "/school-admin/whiteboard". */
  route: string;
  /** WHITEBOARD_ID from this instance's _components/instance.ts. */
  id: string;
}

// The parts of the File System Access API the export uses, declared here because TypeScript's DOM
// library doesn't include the directory picker.
export interface WritableFile {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}
export interface FileHandle {
  createWritable(): Promise<WritableFile>;
  getFile(): Promise<{ text(): Promise<string> }>;
}
export interface DirectoryHandle {
  name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
  keys(): AsyncIterableIterator<string>;
}
export type DirectoryPicker = (options?: { id?: string; mode?: "read" | "readwrite" }) => Promise<DirectoryHandle>;

/** The browser's directory picker, when it has one. */
export function directoryPicker(): DirectoryPicker | undefined {
  if (typeof window === "undefined") return undefined;
  const picker = (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
  return typeof picker === "function" ? picker.bind(window) : undefined;
}

/** Where a page named \`routeName\` belongs, and the URL it will open at. */
export function destination(instance: WhiteboardInstance, routeName: string): { path: string; url: string } {
  return { path: instance.folder + "/" + routeName + "/page.tsx", url: instance.route + "/" + routeName };
}

/** Why a route name can't be used, or undefined when it can. */
export function routeNameProblem(routeName: string): string | undefined {
  if (!ROUTE_NAME_PATTERN.test(routeName)) return "Use lowercase letters, digits and single hyphens, like page-1.";
  return undefined;
}

export type SaveOutcome =
  | { ok: true; path: string; url: string; directory: DirectoryHandle }
  | { ok: false; reason: "unsupported" | "cancelled" | "denied" | "wrong-folder" | "exists" | "invalid-name" | "failed"; message: string };

const errorName = (error: unknown) => (error && typeof error === "object" && "name" in error ? String((error as { name: unknown }).name) : "");

// The Web Locks API: one holder per lock name at a time, across every tab of the origin.
interface LockManager {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

// Where the browser has no Web Locks, saves are at least serialized within this tab.
const tabQueues = new Map<string, Promise<unknown>>();

/** Runs \`task\` while holding the lock \`name\`, so no other save to that page runs at the same time. */
function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : (navigator as unknown as { locks?: LockManager }).locks;
  if (locks && typeof locks.request === "function") return locks.request(name, task);
  const run = (tabQueues.get(name) ?? Promise.resolve()).then(task);
  tabQueues.set(name, run.catch(() => undefined));
  return run;
}

async function isEmpty(directory: DirectoryHandle): Promise<boolean> {
  for await (const _entry of directory.keys()) return false;
  return true;
}

const INSTANCE_ID_PATTERN = /^export const WHITEBOARD_ID = "([0-9a-f-]{36})";$/m;

/** The identifier in a folder's _components/instance.ts, or undefined when it isn't an instance. */
async function instanceIdOf(directory: DirectoryHandle): Promise<string | undefined> {
  try {
    const components = await directory.getDirectoryHandle("_components");
    const file = await (await components.getFileHandle("instance.ts")).getFile();
    return INSTANCE_ID_PATTERN.exec(await file.text())?.[1];
  } catch {
    return undefined;
  }
}

async function exists(directory: DirectoryHandle, name: string): Promise<boolean> {
  try {
    await directory.getDirectoryHandle(name);
    return true;
  } catch (error) {
    if (errorName(error) === "NotFoundError") return false;
    // A file (not a folder) with that name is in the way too.
    if (errorName(error) === "TypeMismatchError") return true;
    throw error;
  }
}

/**
 * Writes \`source\` to <instance>/<routeName>/page.tsx. \`directory\` is the instance folder chosen
 * earlier; without one the picker asks for it. The chosen folder must be this instance: same name,
 * and the same identifier in its _components/instance.ts (another project's folder of the same
 * name has its own). An existing page folder is left untouched.
 */
export async function saveToProject(
  instance: WhiteboardInstance,
  routeName: string,
  source: string,
  options: { picker?: DirectoryPicker; directory?: DirectoryHandle },
): Promise<SaveOutcome> {
  const target = destination(instance, routeName);
  const problem = routeNameProblem(routeName);
  if (problem) return { ok: false, reason: "invalid-name", message: problem };

  let directory = options.directory;
  if (!directory) {
    if (!options.picker) {
      return {
        ok: false,
        reason: "unsupported",
        message: "This browser can't write to project folders. Use Download TSX and save the file as " + target.path + ".",
      };
    }
    try {
      directory = await options.picker({ id: "acaraje-whiteboard", mode: "readwrite" });
    } catch (error) {
      if (errorName(error) === "AbortError") return { ok: false, reason: "cancelled", message: "Export cancelled: no folder was chosen." };
      return { ok: false, reason: "denied", message: "The folder couldn't be opened. Use Download TSX and save the file as " + target.path + "." };
    }
  }

  const instanceName = instance.folder.split("/").pop() ?? "";
  const isInstance = directory.name === instanceName && (await instanceIdOf(directory)) === instance.id;
  if (!isInstance) {
    return {
      ok: false,
      reason: "wrong-folder",
      message:
        'Choose this Whiteboard\\'s folder, "' + instance.folder + '" in this project, so the page lands at ' + target.path +
        ". The folder you chose isn't this Whiteboard (it may be another project's).",
    };
  }

  const chosen = directory;
  const taken: SaveOutcome = { ok: false, reason: "exists", message: target.path + " already exists and was left as it is. Choose another name." };
  try {
    // The check and the write happen under one lock per page, so two saves to the same name (in
    // this tab or another) can't both find it free. The new folder must still be empty once
    // created: the browser can't create a folder exclusively, so this also leaves alone a folder
    // that a writer outside the browser filled in the meantime.
    return await withLock("acaraje-whiteboard-save:" + target.path, async (): Promise<SaveOutcome> => {
      if (await exists(chosen, routeName)) return taken;
      const folder = await chosen.getDirectoryHandle(routeName, { create: true });
      if (!(await isEmpty(folder))) return taken;
      const file = await folder.getFileHandle("page.tsx", { create: true });
      const writable = await file.createWritable();
      await writable.write(source);
      await writable.close();
      return { ok: true, ...target, directory: chosen };
    });
  } catch (error) {
    if (errorName(error) === "NotAllowedError") {
      return { ok: false, reason: "denied", message: "Permission to write was declined. Use Download TSX and save the file as " + target.path + "." };
    }
    return { ok: false, reason: "failed", message: "The page couldn't be written (" + String((error as Error)?.message ?? error) + "). Use Download TSX instead." };
  }
}

/** The first page-N folder the instance doesn't hold yet. */
export async function nextFreeRouteName(directory: DirectoryHandle): Promise<string> {
  for (let index = 1; ; index++) {
    const name = "page-" + index;
    if (!(await exists(directory, name))) return name;
  }
}

/** Downloads \`source\` as page.tsx. */
export function downloadTsx(source: string): void {
  const url = URL.createObjectURL(new Blob([source], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "page.tsx";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
`);

export default writeWhiteboardSave;
