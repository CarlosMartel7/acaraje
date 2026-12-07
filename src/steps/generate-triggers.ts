import fs from "fs";
import path from "path";

import writeTriggersScript from "../../templates/scripts/acaraje-triggers";
import writeTriggerRead from "../../templates/lib/triggers/read";
import { TRIGGERS_SCRIPT } from "../triggers/inspect";
import { readParsedTriggers, writeParsedTriggersFile } from "../triggers/parsed-triggers";

export const NOT_INSPECTED_REASON = "The database's trigger catalog hasn't been read yet.";

// The panel's trigger inspection: scripts/acaraje-triggers.ts, which the CLI runs once the
// project's dependencies are installed (see refreshParsedTriggers), a lib/parsed-triggers.ts the
// panel can compile against until then, and lib/triggers/read.ts, which the Triggers pages' routes
// read it through in both API layers. An existing lib/parsed-triggers.ts is the last verified
// state and is kept.
export function generateTriggers(
  dialect: Triggers.Dialect,
  orm: "prisma" | "pure-sql",
  baseDir: string = process.cwd(),
): void {
  const script = path.join(baseDir, TRIGGERS_SCRIPT);
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, writeTriggersScript(dialect, orm).toString());

  const read = path.join(baseDir, "lib", "triggers", "read.ts");
  fs.mkdirSync(path.dirname(read), { recursive: true });
  fs.writeFileSync(read, writeTriggerRead().toString());

  if (!readParsedTriggers(baseDir)) {
    writeParsedTriggersFile({ status: "unavailable", reason: NOT_INSPECTED_REASON }, baseDir);
  }
}
