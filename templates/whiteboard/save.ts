import { registrySource } from "../registry/source";

// Puts an exported page in the project: written straight into this Whiteboard's folder through
// the browser's directory picker (Chromium-based browsers), or downloaded for manual placement.
// An existing page folder is never written over.
export const writeWhiteboardSave = registrySource(`
import { ROUTE_NAME_PATTERN } from "./export";

/** This Whiteboard instance: where it lives in the project and the URL it opens at. */
export interface WhiteboardInstance {
  /** Project-relative folder, e.g. "app/school-admin/whiteboard". */
  folder: string;
  /** e.g. "/school-admin/whiteboard". */
  route: string;
}

// The parts of the File System Access API the export uses, declared here because TypeScript's DOM
// library doesn't include the directory picker.
export interface WritableFile {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}
export interface FileHandle {
  createWritable(): Promise<WritableFile>;
}
export interface DirectoryHandle {
  name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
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
 * earlier; without one the picker asks for it. The chosen folder must be this instance (same
 * name, with its _components/ folder), and an existing page folder is left untouched.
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
  const isInstance = directory.name === instanceName && (await exists(directory, "_components").catch(() => false));
  if (!isInstance) {
    return {
      ok: false,
      reason: "wrong-folder",
      message: 'Choose this Whiteboard\\'s folder, "' + instance.folder + '", so the page lands at ' + target.path + ".",
    };
  }

  try {
    if (await exists(directory, routeName)) {
      return { ok: false, reason: "exists", message: target.path + " already exists and was left as it is. Choose another name." };
    }
    const folder = await directory.getDirectoryHandle(routeName, { create: true });
    const file = await folder.getFileHandle("page.tsx", { create: true });
    const writable = await file.createWritable();
    await writable.write(source);
    await writable.close();
    return { ok: true, ...target, directory };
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
