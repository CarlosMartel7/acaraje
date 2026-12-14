import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import { CatalogEntry, resolveEntries } from "../registry/contract";
import writeWhiteboardLayout from "../../templates/whiteboard/layout";
import writeWhiteboardPage from "../../templates/whiteboard/page";
import writeWhiteboardEditor from "../../templates/whiteboard/editor";
import writeWhiteboardBoard from "../../templates/whiteboard/board";
import writeWhiteboardGeometry from "../../templates/whiteboard/geometry";
import writeWhiteboardPicker from "../../templates/whiteboard/picker";
import writeWhiteboardInspector from "../../templates/whiteboard/inspector";
import writeWhiteboardExport from "../../templates/whiteboard/export";
import writeWhiteboardExportPanel from "../../templates/whiteboard/export-panel";
import writeWhiteboardSave from "../../templates/whiteboard/save";
import { writeWhiteboardPieces } from "../../templates/whiteboard/pieces";
import { writeWhiteboardInstance } from "../../templates/whiteboard/instance";

// A Whiteboard instance is one self-contained folder under the panel's routes:
//
//   app/<panel>/<folder>/
//     layout.tsx          development-only guard for the editor and every exported page
//     page.tsx            the editor
//     _components/        the editor, its piece list, the instance's identifier (instance.ts),
//                         and preview copies of the catalog files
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
  /** The identifier generated with the instance (_components/instance.ts); exports check it. */
  id: string;
  /** npm dependencies the preview components need. */
  dependencies: Record<string, string>;
}

/** Every file of a Whiteboard instance with identifier `id`, relative to its folder. */
export function whiteboardFiles(catalog: CatalogEntry[], id: string): { path: string; content: string }[] {
  const resolution = placeableResolution(catalog);
  return [
    { path: `${PREVIEW_DIR}/instance.ts`, content: writeWhiteboardInstance(id)() },
    { path: "layout.tsx", content: writeWhiteboardLayout() },
    { path: "page.tsx", content: writeWhiteboardPage() },
    { path: `${PREVIEW_DIR}/editor.tsx`, content: writeWhiteboardEditor() },
    { path: `${PREVIEW_DIR}/board.ts`, content: writeWhiteboardBoard() },
    { path: `${PREVIEW_DIR}/geometry.ts`, content: writeWhiteboardGeometry() },
    { path: `${PREVIEW_DIR}/picker.tsx`, content: writeWhiteboardPicker() },
    { path: `${PREVIEW_DIR}/inspector.tsx`, content: writeWhiteboardInspector() },
    { path: `${PREVIEW_DIR}/export.ts`, content: writeWhiteboardExport() },
    { path: `${PREVIEW_DIR}/export-panel.tsx`, content: writeWhiteboardExportPanel() },
    { path: `${PREVIEW_DIR}/save.ts`, content: writeWhiteboardSave() },
    { path: `${PREVIEW_DIR}/pieces.ts`, content: writeWhiteboardPieces(resolution.entries)() },
    ...resolution.files.map((file) => ({ path: `${PREVIEW_DIR}/${file.path}`, content: file.content })),
  ];
}

function placeableResolution(catalog: CatalogEntry[]) {
  const resolution = resolveEntries(catalog, catalog.filter((entry) => entry.piece).map((entry) => entry.id));
  if (!resolution.ok) throw new Error(`Unknown catalog entries: ${resolution.unknown.join(", ")}`);
  return resolution;
}

/** npm dependencies of every placeable piece. */
export function whiteboardDependencies(catalog: CatalogEntry[]): Record<string, string> {
  return placeableResolution(catalog).dependencies;
}

/** Panel files the editor itself imports through "@/". */
const EDITOR_PROJECT_FILES = ["components/ui/button.tsx", "components/ui/input.tsx", "components/ui/select.tsx", "components/ui/tabs.tsx"];

/** Panel files the editor and the preview components import through "@/". */
export function whiteboardProjectFiles(catalog: CatalogEntry[]): string[] {
  return [...new Set([...placeableResolution(catalog).projectFiles, ...EDITOR_PROJECT_FILES])].sort();
}

/**
 * The first folder name free under `panelDir`: whiteboard, then whiteboard-1, whiteboard-2, …
 * A taken name is skipped whatever it holds, so existing instances and their exported pages are
 * never touched.
 */
export function nextWhiteboardFolder(panelDir: string): string {
  for (let index = 0; ; index++) {
    const folder = index === 0 ? WHITEBOARD_FOLDER : `${WHITEBOARD_FOLDER}-${index}`;
    if (!fs.existsSync(path.join(panelDir, folder))) return folder;
  }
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
  const id = randomUUID();
  const files = whiteboardFiles(catalog, id);
  for (const file of files) {
    const out = path.join(target, file.path);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, file.content, { flag: "wx" });
  }
  return { folder: relative, route: `/${panelSegment}/${folder}`, id, dependencies: whiteboardDependencies(catalog) };
}
