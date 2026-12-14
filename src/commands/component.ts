import * as p from "@clack/prompts";
import { CATALOG_VERSION, loadCatalog } from "../registry/catalog";
import { REGISTRY_DIR } from "../registry/contract";
import { FileResult, InstallResult, installComplete, installEntries } from "../registry/install";

const FILE_LABELS: Record<FileResult["outcome"], string> = {
  created: "Created",
  reused: "Already installed (identical)",
  conflict: "Kept your edited file (differs from the catalog)",
  failed: "Could not write",
};

/** The terminal report of an install, one section per outcome. */
export function formatInstallReport(result: Extract<InstallResult, { ok: true }>): string[] {
  const sections: string[] = [];
  for (const outcome of ["created", "reused", "conflict", "failed"] as const) {
    const files = result.files.filter((file) => file.outcome === outcome);
    if (files.length === 0) continue;
    const lines = files.map((file) => `  ${file.path}${file.error ? ` (${file.error})` : ""}`);
    sections.push(`${FILE_LABELS[outcome]}:\n${lines.join("\n")}`);
  }

  const added = result.dependencies.filter((dependency) => dependency.outcome === "added");
  if (added.length > 0 && result.dependencyError === undefined) {
    sections.push(
      `Added to package.json (run \`npm install\`):\n${added.map((dependency) => `  ${dependency.name}@${dependency.wanted}`).join("\n")}`,
    );
  }
  const incompatible = result.dependencies.filter((dependency) => dependency.outcome === "incompatible");
  if (incompatible.length > 0) {
    const lines = incompatible.map((dependency) =>
      dependency.declared === undefined
        ? `  ${dependency.name}: needs ${dependency.wanted}`
        : `  ${dependency.name}: the components were built for ${dependency.wanted}, the project declares ${dependency.declared}`,
    );
    sections.push(`Check these dependencies (package.json was not changed for them):\n${lines.join("\n")}`);
  }
  if (result.dependencyError) sections.push(result.dependencyError);
  return sections;
}

export async function ComponentAdd(ids: string[]): Promise<void> {
  p.intro(`Add components from the Acaraje Registry v${CATALOG_VERSION}`);
  const catalog = loadCatalog();
  const result = installEntries(process.cwd(), catalog, ids);
  if (!result.ok) {
    p.cancel(result.reason);
    process.exit(1);
  }

  const requested = result.entries.filter((entry) => ids.includes(entry.id));
  const extra = result.entries.filter((entry) => !ids.includes(entry.id));
  p.log.info(
    `Installing ${requested.map((entry) => entry.id).join(", ")}` +
      (extra.length > 0 ? `, with ${extra.map((entry) => entry.id).join(", ")}` : "") +
      ` into ${REGISTRY_DIR}/.`,
  );
  const complete = installComplete(result);
  for (const section of formatInstallReport(result)) {
    if (section.startsWith(FILE_LABELS.created) || section.startsWith(FILE_LABELS.reused) || section.startsWith("Added")) p.log.message(section);
    else p.log.warn(section);
  }
  for (const entry of requested) p.note(entry.example, `Usage: ${entry.title}`);

  if (!complete) {
    p.outro("Some components were not fully installed; see the warnings above.");
    process.exit(1);
  }
  p.outro("The installed files are yours to edit; Acaraje never overwrites them.");
}

export function ComponentList(): void {
  const catalog = loadCatalog();
  const width = Math.max(...catalog.map((entry) => entry.id.length));
  console.log(`Acaraje Registry v${CATALOG_VERSION}\n`);
  for (const entry of catalog) console.log(`${entry.id.padEnd(width)}  ${entry.description}`);
}

export default ComponentAdd;
