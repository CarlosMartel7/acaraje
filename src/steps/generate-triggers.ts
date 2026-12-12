import fs from "fs";
import path from "path";

import writeTriggersScript from "../../templates/scripts/acaraje-triggers";
import writeTriggerTypes from "../../templates/lib/triggers/types";
import writeTriggerRead from "../../templates/lib/triggers/read";
import writeTriggerSql from "../../templates/lib/triggers/sql";
import writeTriggerProposal from "../../templates/lib/triggers/proposal";
import writeTriggerTarget from "../../templates/lib/triggers/target";
import writeTriggerProposalStore from "../../templates/lib/triggers/proposal-store";
import writeTriggerAudit from "../../templates/lib/triggers/audit";
import writeTriggerVerify from "../../templates/lib/triggers/verify";

// lib/triggers/*, shared by the Triggers pages' routes in both API layers.
const TRIGGER_LIB_FILES: Record<string, (project: string) => { toString(): string }> = {
  "types.d.ts": writeTriggerTypes,
  "read.ts": writeTriggerRead,
  "sql.ts": writeTriggerSql,
  "proposal.ts": writeTriggerProposal,
  "target.ts": writeTriggerTarget,
  "proposal-store.ts": writeTriggerProposalStore,
  "audit.ts": writeTriggerAudit,
  "verify.ts": writeTriggerVerify,
};
import { TRIGGERS_SCRIPT } from "../triggers/inspect";
import { readParsedTriggers, writeParsedTriggersFile } from "../triggers/parsed-triggers";
import { sanitizeProjectName } from "./generate-folders";

export const NOT_INSPECTED_REASON = "The database's trigger catalog hasn't been read yet.";

// The panel's trigger inspection: scripts/acaraje-triggers.ts, which the CLI runs once the
// project's dependencies are installed (see refreshParsedTriggers), a lib/parsed-triggers.ts the
// panel can compile against until then, and lib/triggers/*, which the Triggers pages' routes read it
// through and prepare trigger changes with, in both API layers. An existing lib/parsed-triggers.ts is the last verified
// state and is kept.
export function generateTriggers(
  name: string,
  dialect: Triggers.Dialect,
  orm: "prisma" | "pure-sql",
  baseDir: string = process.cwd(),
): void {
  const script = path.join(baseDir, TRIGGERS_SCRIPT);
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, writeTriggersScript(dialect, orm).toString());

  const libDir = path.join(baseDir, "lib", "triggers");
  fs.mkdirSync(libDir, { recursive: true });
  for (const [file, write] of Object.entries(TRIGGER_LIB_FILES)) {
    fs.writeFileSync(path.join(libDir, file), write(sanitizeProjectName(name)).toString());
  }

  if (!readParsedTriggers(baseDir)) {
    writeParsedTriggersFile({ status: "unavailable", reason: NOT_INSPECTED_REASON }, baseDir);
  }
}
