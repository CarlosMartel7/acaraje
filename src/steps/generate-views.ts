import fs from "fs";
import path from "path";

import { ApiLayer } from "../shared/api-layer";
import writeViewProposal from "../../templates/lib/views/proposal";
import writeViewProposalStore from "../../templates/lib/views/proposal-store";
import writeViewProposalRoute from "../../templates/api/views/proposal/route";
import writeViewDefinitionRoute from "../../templates/api/views/definition/route";
import writeViewChangesRouter from "../../templates/trpc/routers/view-changes";
import writeViewVerify from "../../templates/lib/views/verify";
import writeViewReviewGate from "../../templates/lib/views/review-gate";
import writeViewsScript from "../../templates/scripts/acaraje-views";
import { sanitizeProjectName } from "./generate-folders";

// The local SQL manager of Database Views: lib/views/proposal.ts reviews a create, edit or drop of a
// view against the last verified catalog read, and lib/views/proposal-store.ts serves it (and the
// installed definition an edit starts from) to a panel started with next dev, saving reviewed
// proposals for `acaraje views prepare`; lib/views/verify.ts and scripts/acaraje-views.ts are what
// `acaraje views` checks, applies and confirms them through. Served by app/api/views/{proposal,definition} (REST) or
// server/trpc/routers/view-changes.ts (tRPC); the hooks are generate-query's, the editor
// components/routes/views/editor.tsx. It reuses the trigger manager's SQL tokenizer and target
// description (lib/triggers/*, written by generateTriggers). None of it depends on the schema, so
// only init writes it.
const VIEW_MANAGER_FILES: Record<string, (project: string) => { toString(): string }> = {
  "proposal.ts": writeViewProposal,
  "proposal-store.ts": writeViewProposalStore,
  "verify.ts": writeViewVerify,
  "review-gate.ts": writeViewReviewGate,
};

/** The project script `acaraje views` checks, confirms and (raw SQL panels) applies changes through. */
export const VIEWS_SCRIPT = path.join("scripts", "acaraje-views.ts");

export function generateViews(name: string, api: ApiLayer = "rest", orm: "prisma" | "pure-sql" = "pure-sql", baseDir: string = process.cwd()): void {
  const script = path.join(baseDir, VIEWS_SCRIPT);
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, writeViewsScript(orm).toString());

  const libDir = path.join(baseDir, "lib", "views");
  fs.mkdirSync(libDir, { recursive: true });
  for (const [file, write] of Object.entries(VIEW_MANAGER_FILES)) {
    fs.writeFileSync(path.join(libDir, file), write(sanitizeProjectName(name)).toString());
  }

  if (api === "trpc") {
    const routersDir = path.join(baseDir, "server", "trpc", "routers");
    fs.mkdirSync(routersDir, { recursive: true });
    fs.writeFileSync(path.join(routersDir, "view-changes.ts"), writeViewChangesRouter().toString());
    return;
  }
  const routes: Record<string, () => { toString(): string }> = { proposal: writeViewProposalRoute, definition: writeViewDefinitionRoute };
  for (const [route, write] of Object.entries(routes)) {
    const routeDir = path.join(baseDir, "app", "api", "views", route);
    fs.mkdirSync(routeDir, { recursive: true });
    fs.writeFileSync(path.join(routeDir, "route.ts"), write().toString());
  }
}
