import fs from "fs";
import path from "path";
import { IMPORT_COMPATIBILITY_SKILL } from "../../templates/skills/import-compatibility";

const skillPath = ".agents/skills/acaraje-import-compatibility/SKILL.md";

export function generateAgentGuidance(baseDir = process.cwd()): void {
  const file = path.join(baseDir, skillPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, IMPORT_COMPATIBILITY_SKILL, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }

  const guide = path.join(baseDir, "AGENTS.md");
  const info = fs.lstatSync(guide, { throwIfNoEntry: false });
  if (info && !info.isFile()) return;
  const existing = info ? fs.readFileSync(guide, "utf8") : "";
  if (existing.includes(skillPath)) return;

  const heading = existing.trim() ? "\n\n## Data Import compatibility\n" : "# AGENTS.md\n\n## Data Import compatibility\n";
  fs.appendFileSync(guide, heading
    + `\nUse the [Data Import compatibility skill](${skillPath}) when reviewing changes to record creation rules.\n`
    + "Developers own their panel customizations and verify their effect on Data Import. Ask for approval before editing project-owned code during a review.\n");
}
