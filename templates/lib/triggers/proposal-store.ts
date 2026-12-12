import { code, imp } from "ts-poet";

import { AUDIT_SETUP_GUIDE } from "../../../src/shared/audit-log";

const z = imp("z@zod");
const parsedTriggers = imp("parsedTriggers@@/lib/parsed-triggers");
const buildProposal = imp("buildProposal@@/lib/triggers/proposal");
const proposalContent = imp("proposalContent@@/lib/triggers/proposal");
const describeTarget = imp("describeTarget@@/lib/triggers/target");
const triggerChangesAllowed = imp("triggerChangesAllowed@@/lib/triggers/read");
const buildAuditProposal = imp("buildAuditProposal@@/lib/triggers/audit");
const auditCaptureOverview = imp("auditCaptureOverview@@/lib/triggers/audit");
const readAuditSetup = imp("readAuditSetup@@/lib/audit/queries");
const auditQuery = imp("auditQuery@@/lib/audit/database");
const AuditQuery = imp("t:AuditQuery@@/lib/audit/queries");

// Written to lib/triggers/proposal-store.ts: the server side of "Review" and "Save for the CLI".
// Only a server running in local development (next dev) prepares trigger changes; a deployed panel
// refuses before reading the request. Audit capture changes also need the AuditLogs table, which is
// checked against the database itself (read only). A saved proposal is a JSON file in the project, named by its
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
    ${z}.object({
      operation: ${z}.literal("audit"),
      table: ${z}.string().min(1).max(512),
      capture: ${z}
        .object({
          operations: ${z}.array(${z}.enum(["INSERT", "UPDATE", "DELETE"])).max(3),
          fields: ${z}.array(${z}.string().min(1).max(512)).max(10_000),
          mode: ${z}.enum(["Detailed", "Summary"]),
          summaryKeys: ${z}.boolean(),
        })
        .nullable(),
    }),
  ]),
  save: ${z}.boolean().default(false),
});

export type ProposalRequest = ${z}.infer<typeof proposalRequestSchema>;

export function proposalCommand(id: string): string {
  return "npx acaraje triggers prepare " + id;
}

/** Where the README explains the AuditLogs table. */
export const AUDIT_SETUP_GUIDE = ${JSON.stringify(AUDIT_SETUP_GUIDE)};

/** Whether the database has a compatible AuditLogs table, read with \`query\` (read only). */
export async function readAuditSetupState(query: ${AuditQuery} = ${auditQuery}): Promise<Triggers.AuditSetupState> {
  try {
    const setup = await ${readAuditSetup}(query);
    return setup.state === "ready" ? { state: "ready" } : setup;
  } catch {
    console.error("Failed to check the AuditLogs table.");
    return { state: "unknown", reason: "The database did not answer the AuditLogs setup check." };
  }
}

type Sources = { state?: Triggers.ParsedTriggers; projectDir?: string; auditSetup?: () => Promise<Triggers.AuditSetupState> };

/** Each table's installed audit capture and whether it can be configured, for the Audit Triggers page. */
export async function auditCaptureState({ state = ${parsedTriggers}, auditSetup = readAuditSetupState }: Sources = {}): Promise<Triggers.AuditCaptureOverview> {
  if (state.status !== "verified") return { status: "unavailable", reason: state.reason };
  return ${auditCaptureOverview}(state, { setup: await auditSetup(), setupGuide: AUDIT_SETUP_GUIDE, changesAllowed: ${triggerChangesAllowed}() });
}

// A proposal only carries a reviewed change to the CLI; the migration file the CLI writes is what
// belongs in version control. The folder ignores itself, so the project's own .gitignore is never
// edited, and a .gitignore already there is left as it is.
const PROPOSALS_GITIGNORE = "# Written by the Acaraje panel: trigger proposals only carry a reviewed change to the CLI.\\n*\\n";

function keepOutOfVersionControl(dir: string): void {
  try {
    fs.writeFileSync(path.join(dir, ".gitignore"), PROPOSALS_GITIGNORE, { flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
}

export type PrepareOutcome =
  | { ok: true; review: Triggers.ProposalReview }
  | { ok: false; status: 400 | 403 | 409 | 500; errors: string[] };

export async function prepareTriggerProposal(
  request: ProposalRequest,
  { state = ${parsedTriggers}, projectDir = process.cwd(), auditSetup = readAuditSetupState }: Sources = {},
): Promise<PrepareOutcome> {
  if (!${triggerChangesAllowed}()) {
    return { ok: false, status: 403, errors: ["Trigger changes can only be prepared in local development (next dev)."] };
  }
  if (state.status !== "verified") {
    return { ok: false, status: 409, errors: ["The trigger catalog hasn't been read, so a change can't be reviewed against it: " + state.reason] };
  }
  const target = ${describeTarget}(process.env.DATABASE_URL, state.catalog.dialect, projectDir);
  if (!target.ok) return { ok: false, status: 500, errors: [target.error] };

  const input = request.input as Triggers.ProposalInput;
  const context = { state, target: target.target, project: PROJECT };
  const built =
    input.operation === "audit"
      ? ${buildAuditProposal}(input, { ...context, setup: input.capture === null ? null : await auditSetup() })
      : ${buildProposal}(input, context);
  if (!built.ok) return { ok: false, status: 400, errors: built.errors };

  const proposal = built.proposal;
  proposal.id = createHash("sha256").update(${proposalContent}(proposal)).digest("hex").slice(0, 16);
  if (!request.save) return { ok: true, review: { proposal, saved: null } };

  const file = path.join(PROPOSALS_DIR, proposal.id + ".json");
  fs.mkdirSync(path.join(projectDir, PROPOSALS_DIR), { recursive: true });
  keepOutOfVersionControl(path.join(projectDir, PROPOSALS_DIR));
  fs.writeFileSync(path.join(projectDir, file), JSON.stringify(proposal, null, 2) + "\\n");
  return { ok: true, review: { proposal, saved: { file: file.split(path.sep).join("/"), command: proposalCommand(proposal.id) } } };
}
`;

export default writeTriggerProposalStore;
