import { code, imp } from "ts-poet";

const z = imp("z@zod");
const parsedTriggers = imp("parsedTriggers@@/lib/parsed-triggers");
const buildProposal = imp("buildProposal@@/lib/triggers/proposal");
const proposalContent = imp("proposalContent@@/lib/triggers/proposal");
const describeTarget = imp("describeTarget@@/lib/triggers/target");
const triggerChangesAllowed = imp("triggerChangesAllowed@@/lib/triggers/read");

// Written to lib/triggers/proposal-store.ts: the server side of "Review" and "Save for the CLI".
// Only a server running in local development (next dev) prepares trigger changes; a deployed panel
// refuses before reading the request. A saved proposal is a JSON file in the project, named by its
// content hash, so the CLI can use it without the panel or a session, and it holds no credentials.
// `project` is the panel's route segment (sanitizeProjectName), recorded in every proposal.
const writeTriggerProposalStore = (project: string) => code`
import { createHash } from "crypto";
import fs from "fs";
import path from "path";

export const PROPOSALS_DIR = path.join(".acaraje", "trigger-proposals");

/** The panel these proposals are prepared in. */
const PROJECT = ${JSON.stringify(project)};

const sql = ${z}.string().min(1).max(200_000);

export const proposalRequestSchema = ${z}.object({
  input: ${z}.discriminatedUnion("operation", [
    ${z}.object({ operation: ${z}.literal("create"), sql, functionSql: sql.optional() }),
    ${z}.object({ operation: ${z}.literal("edit"), id: ${z}.string().min(1), sql, functionSql: sql.optional() }),
    ${z}.object({ operation: ${z}.literal("remove"), id: ${z}.string().min(1), dropFunction: ${z}.boolean().optional() }),
  ]),
  save: ${z}.boolean().default(false),
});

export type ProposalRequest = ${z}.infer<typeof proposalRequestSchema>;

export function proposalCommand(id: string): string {
  return "npx acaraje triggers prepare " + id;
}

export type PrepareOutcome =
  | { ok: true; review: Triggers.ProposalReview }
  | { ok: false; status: 400 | 403 | 409 | 500; errors: string[] };

export function prepareTriggerProposal(
  request: ProposalRequest,
  { state = ${parsedTriggers}, projectDir = process.cwd() }: { state?: Triggers.ParsedTriggers; projectDir?: string } = {},
): PrepareOutcome {
  if (!${triggerChangesAllowed}()) {
    return { ok: false, status: 403, errors: ["Trigger changes can only be prepared in local development (next dev)."] };
  }
  if (state.status !== "verified") {
    return { ok: false, status: 409, errors: ["The trigger catalog hasn't been read, so a change can't be reviewed against it: " + state.reason] };
  }
  const target = ${describeTarget}(process.env.DATABASE_URL, state.catalog.dialect, projectDir);
  if (!target.ok) return { ok: false, status: 500, errors: [target.error] };

  const built = ${buildProposal}(request.input as Triggers.ProposalInput, { state, target: target.target, project: PROJECT });
  if (!built.ok) return { ok: false, status: 400, errors: built.errors };

  const proposal = built.proposal;
  proposal.id = createHash("sha256").update(${proposalContent}(proposal)).digest("hex").slice(0, 16);
  if (!request.save) return { ok: true, review: { proposal, saved: null } };

  const file = path.join(PROPOSALS_DIR, proposal.id + ".json");
  fs.mkdirSync(path.join(projectDir, PROPOSALS_DIR), { recursive: true });
  fs.writeFileSync(path.join(projectDir, file), JSON.stringify(proposal, null, 2) + "\\n");
  return { ok: true, review: { proposal, saved: { file: file.split(path.sep).join("/"), command: proposalCommand(proposal.id) } } };
}
`;

export default writeTriggerProposalStore;
