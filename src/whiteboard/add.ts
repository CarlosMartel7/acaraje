import fs from "fs";
import path from "path";
import { CatalogEntry } from "../registry/contract";
import { DependencyResult, ensureDependencies, missingProjectFiles } from "../registry/install";
import { DESIGN_FILE, panelRouteSegment, readDesignConfig } from "../shared/design-config";
import { WhiteboardInstance, generateWhiteboard, nextWhiteboardFolder, whiteboardProjectFiles } from "./generate";

export type AddWhiteboardResult =
  | { ok: true; instance: WhiteboardInstance; dependencies: DependencyResult[]; dependencyError?: string }
  | { ok: false; reason: string };

/**
 * Adds a Whiteboard instance to the existing panel at `baseDir`, whatever PANEL.config.whiteboard
 * says. The panel is located through acaraje-design.json (its name gives app/<panel>/), and the
 * instance takes the first free folder: whiteboard, whiteboard-1, whiteboard-2, …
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

  const instance = generateWhiteboard(baseDir, segment, catalog, nextWhiteboardFolder(panelDir));
  const dependencies = ensureDependencies(baseDir, instance.dependencies);
  return {
    ok: true,
    instance,
    dependencies: dependencies.dependencies,
    ...(dependencies.ok ? {} : { dependencyError: dependencies.reason }),
  };
}
