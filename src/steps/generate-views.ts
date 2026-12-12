import fs from "fs";
import path from "path";

import writeViewProposal from "../../templates/lib/views/proposal";
import writeViewProposalStore from "../../templates/lib/views/proposal-store";
import { sanitizeProjectName } from "./generate-folders";

// The local SQL manager of Database Views: lib/views/proposal.ts reviews a create, edit or drop of a
// view against the last verified catalog read, and lib/views/proposal-store.ts serves it (and the
// installed definition an edit starts from) to a panel started with next dev, saving reviewed
// proposals for `acaraje views prepare`. Both API layers' routes read it. It reuses the trigger
// manager's SQL tokenizer and target description (lib/triggers/*, written by generateTriggers).
const VIEW_MANAGER_FILES: Record<string, (project: string) => { toString(): string }> = {
  "proposal.ts": writeViewProposal,
  "proposal-store.ts": writeViewProposalStore,
};

export function generateViews(name: string, baseDir: string = process.cwd()): void {
  const libDir = path.join(baseDir, "lib", "views");
  fs.mkdirSync(libDir, { recursive: true });
  for (const [file, write] of Object.entries(VIEW_MANAGER_FILES)) {
    fs.writeFileSync(path.join(libDir, file), write(sanitizeProjectName(name)).toString());
  }
}
