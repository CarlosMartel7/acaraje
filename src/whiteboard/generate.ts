import fs from "fs";
import path from "path";
import { CatalogEntry, resolveEntries } from "../registry/contract";
import writeWhiteboardLayout from "../../templates/whiteboard/layout";
import writeWhiteboardPage from "../../templates/whiteboard/page";
import writeWhiteboardEditor from "../../templates/whiteboard/editor";
import { writeWhiteboardPieces } from "../../templates/whiteboard/pieces";

// A Whiteboard instance is one self-contained folder under the panel's routes:
//
//   app/<panel>/<folder>/
//     layout.tsx          development-only guard for the editor and every exported page
//     page.tsx            the editor
//     _components/        the editor, its piece list, and preview copies of the catalog files
//     <page-name>/page.tsx  exported pages, added later by the developer
//
// Next.js never routes "_"-prefixed folders, and nothing outside the folder imports from it, so
// deleting the folder removes the instance completely.

export const WHITEBOARD_FOLDER = "whiteboard";
export const PREVIEW_DIR = "_components";

export interface WhiteboardInstance {
  /** The instance folder, relative to the project root: app/<panel>/<folder>. */
  folder: string;
  /** The URL path the editor opens at: /<panel>/<folder>. */
  route: string;
  /** npm dependencies the preview components need. */
  dependencies: Record<string, string>;
}

/** Every file of a Whiteboard instance, relative to its folder. */
export function whiteboardFiles(catalog: CatalogEntry[]): { path: string; content: string }[] {
  const placeable = catalog.filter((entry) => entry.piece).map((entry) => entry.id);
  const resolution = resolveEntries(catalog, placeable);
  if (!resolution.ok) throw new Error(`Unknown catalog entries: ${resolution.unknown.join(", ")}`);
  return [
    { path: "layout.tsx", content: writeWhiteboardLayout() },
    { path: "page.tsx", content: writeWhiteboardPage() },
    { path: `${PREVIEW_DIR}/editor.tsx`, content: writeWhiteboardEditor() },
    { path: `${PREVIEW_DIR}/pieces.ts`, content: writeWhiteboardPieces(resolution.entries)() },
    ...resolution.files.map((file) => ({ path: `${PREVIEW_DIR}/${file.path}`, content: file.content })),
  ];
}

/** npm dependencies of every placeable piece. */
export function whiteboardDependencies(catalog: CatalogEntry[]): Record<string, string> {
  const resolution = resolveEntries(catalog, catalog.filter((entry) => entry.piece).map((entry) => entry.id));
  if (!resolution.ok) throw new Error(`Unknown catalog entries: ${resolution.unknown.join(", ")}`);
  return resolution.dependencies;
}

/**
 * Writes a Whiteboard instance into app/<panelSegment>/<folder>/. The folder must not exist yet:
 * an instance is never written over another one or over the developer's files.
 */
export function generateWhiteboard(
  baseDir: string,
  panelSegment: string,
  catalog: CatalogEntry[],
  folder: string = WHITEBOARD_FOLDER,
): WhiteboardInstance {
  const relative = path.posix.join("app", panelSegment, folder);
  const target = path.join(baseDir, relative);
  if (fs.existsSync(target)) throw new Error(`${relative} already exists`);
  const files = whiteboardFiles(catalog);
  for (const file of files) {
    const out = path.join(target, file.path);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, file.content, { flag: "wx" });
  }
  return { folder: relative, route: `/${panelSegment}/${folder}`, dependencies: whiteboardDependencies(catalog) };
}
