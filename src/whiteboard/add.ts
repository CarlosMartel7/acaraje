import fs from "fs";
import path from "path";
import { CatalogEntry } from "../registry/contract";
import { DependencyResult, ensureDependencies, missingProjectFiles } from "../registry/install";
import { DESIGN_FILE, panelRouteSegment, readDesignConfig } from "../shared/design-config";
import { WhiteboardInstance, generateWhiteboard, nextWhiteboardFolder, whiteboardDependencies, whiteboardProjectFiles } from "./generate";

export type AddWhiteboardResult =
  | { ok: true; instance: WhiteboardInstance; dependencies: DependencyResult[] }
  | { ok: false; reason: string };

/**
 * Adds a Whiteboard instance to the existing panel at `baseDir`, whatever PANEL.config.whiteboard
 * says. The panel is located through acaraje-design.json (its name gives app/<panel>/), and the
 * instance takes the first free folder: whiteboard, whiteboard-1, whiteboard-2, …
 *
 * The packages the editor needs are added to package.json first: when that fails (no or invalid
 * package.json, or it can't be written), nothing is generated, so a retry after the fix creates
 * the instance that was asked for rather than a second, numbered one.
 */
export function addWhiteboard(baseDir: string, catalog: CatalogEntry[]): AddWhiteboardResult {
  const design = readDesignConfig(baseDir);
  if (!design.ok) {
    return { ok: false, reason: `Cannot locate the panel through ${DESIGN_FILE}:\n${design.issues.map((issue) => `  - ${issue}`).join("\n")}` };
  }
  const segment = panelRouteSegment(design.config.PANEL.config.name);
  const panelDir = path.join(baseDir, "app", segment);
  if (!fs.existsSync(panelDir)) {
    return { ok: false, reason: `No generated panel at app/${segment}/. Run \`npx acaraje init\` first.` };
  }
  const missing = missingProjectFiles(baseDir, whiteboardProjectFiles(catalog));
  if (missing.length > 0) {
    return { ok: false, reason: `The panel is missing files the Whiteboard imports through "@/": ${missing.join(", ")}.` };
  }

  const dependencies = ensureDependencies(baseDir, whiteboardDependencies(catalog));
  if (!dependencies.ok) return { ok: false, reason: `${dependencies.reason} No Whiteboard was added.` };
  const instance = generateWhiteboard(baseDir, segment, catalog, nextWhiteboardFolder(panelDir));
  return { ok: true, instance, dependencies: dependencies.dependencies };
}
