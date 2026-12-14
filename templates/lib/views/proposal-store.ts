import { code, imp } from "ts-poet";

const z = imp("z@zod");
const verifiedViews = imp("verifiedViews@@/lib/views/catalog");
const localPanel = imp("localPanel@@/lib/views/exposure");
const schemaMetadata = imp("schemaMetadata@@/lib/parsed-schema");
const buildViewProposal = imp("buildViewProposal@@/lib/views/proposal");
const viewProposalContent = imp("viewProposalContent@@/lib/views/proposal");
const installedViewSql = imp("installedViewSql@@/lib/views/proposal");
const viewDependents = imp("viewDependents@@/lib/views/proposal");
const describeTarget = imp("describeTarget@@/lib/triggers/target");

/** Where saved view proposals go, relative to the project. */
export const VIEW_PROPOSALS_DIR = ".acaraje/view-proposals";

// Written to lib/views/proposal-store.ts: the server side of the local SQL manager's "Review" and
// "Save for the CLI", and of the installed definition an edit starts from. Only a panel started with
// next dev answers; a deployed panel refuses before reading the request, so view definitions never
// leave a deployed panel. A saved proposal is a JSON file in the project, named by its content hash,
// which the CLI prepares and applies without the panel or a session; it holds no credentials.
// `project` is the panel's route segment (sanitizeProjectName), recorded in every proposal.
const writeViewProposalStore = (project: string) => code`
import { createHash } from "crypto";
import fs from "fs";
import path from "path";

export const PROPOSALS_DIR = path.join(${JSON.stringify(VIEW_PROPOSALS_DIR)}.split("/").join(path.sep));

/** The panel these proposals are prepared in. */
const PROJECT = ${JSON.stringify(project)};

const sql = ${z}.string().min(1).max(200_000);
const id = ${z}.string().min(1).max(2_048);

export const viewProposalRequestSchema = ${z}.object({
  input: ${z}.discriminatedUnion("operation", [
    ${z}.object({ operation: ${z}.literal("create"), sql }),
    ${z}.object({ operation: ${z}.literal("edit"), id, sql }),
    ${z}.object({ operation: ${z}.literal("drop"), id }),
  ]),
  save: ${z}.boolean().default(false),
  expectedId: ${z}.string().regex(/^[a-f0-9]{16}$/).optional(),
});

export type ViewProposalRequest = ${z}.infer<typeof viewProposalRequestSchema>;

export function viewProposalCommand(id: string): string {
  return "npx acaraje views prepare " + id;
}

type State = { verifiedAt: string; dialect: SchemaMetadata.Dialect; views: SchemaMetadata.View[] } | null;
type Sources = { state?: State; tables?: { schema: string | null; name: string }[]; projectDir?: string };

const LOCAL_ONLY = "View definitions can only be read and changed in a panel started with next dev.";
const NOT_READ = "The views haven't been read from the database, so a change can't be reviewed against them. Synchronize the views first.";

function knownTables(): { schema: string | null; name: string }[] {
  return ${schemaMetadata}.tables.map((table: SchemaMetadata.TableMetadata) => ({ schema: table.schema, name: table.name }));
}

// A proposal only carries a reviewed change to the CLI; the migration the CLI writes is what belongs
// in version control. The folder ignores itself, so the project's own .gitignore is never edited.
const PROPOSALS_GITIGNORE = "# Written by the Acaraje panel: view proposals only carry a reviewed change to the CLI.\\n*\\n";

function keepOutOfVersionControl(dir: string): void {
  try {
    fs.writeFileSync(path.join(dir, ".gitignore"), PROPOSALS_GITIGNORE, { flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
}

export type ViewDefinitionOutcome = { ok: true; definition: Views.Definition } | { ok: false; status: 403 | 404 | 409; error: string };

/** The installed definition an edit starts from, with the views that read it: local panel only. */
export function viewDefinition(id: string, { state = ${verifiedViews}() }: Sources = {}): ViewDefinitionOutcome {
  if (!${localPanel}()) return { ok: false, status: 403, error: LOCAL_ONLY };
  if (!state) return { ok: false, status: 409, error: NOT_READ };
  const view = state.views.find((candidate) => candidate.id === id);
  if (!view) return { ok: false, status: 404, error: "View not found" };
  const sql = ${installedViewSql}(view, state.dialect);
  if (sql === null) return { ok: false, status: 409, error: "The panel's database user can't read this view's definition." };
  const { dependents } = ${viewDependents}(view, state.views, state.dialect);
  return { ok: true, definition: { id: view.id, schema: view.schema, name: view.name, sql, dependents } };
}

export type ViewPrepareOutcome = { ok: true; review: Views.ProposalReview } | { ok: false; status: 400 | 403 | 409 | 500; errors: string[] };

/** Reviews a change against the last verified catalog read and, when asked, saves it for the CLI. */
export function prepareViewProposal(
  request: ViewProposalRequest,
  { state = ${verifiedViews}(), tables, projectDir = process.cwd() }: Sources = {},
): ViewPrepareOutcome {
  if (!${localPanel}()) return { ok: false, status: 403, errors: [LOCAL_ONLY] };
  if (!state) return { ok: false, status: 409, errors: [NOT_READ] };
  const target = ${describeTarget}(process.env.DATABASE_URL, state.dialect, projectDir);
  if (!target.ok) return { ok: false, status: 500, errors: [target.error] };

  const built = ${buildViewProposal}(request.input, {
    views: state.views,
    tables: tables ?? knownTables(),
    dialect: state.dialect,
    verifiedAt: state.verifiedAt,
    target: target.target,
    project: PROJECT,
  });
  if (!built.ok) return { ok: false, status: 400, errors: built.errors };

  const proposal = built.proposal;
  proposal.id = createHash("sha256").update(${viewProposalContent}(proposal)).digest("hex").slice(0, 16);
  if (!request.save) return { ok: true, review: { proposal, saved: null } };
  if (!request.expectedId || request.expectedId !== proposal.id) {
    return { ok: false, status: 409, errors: ["The draft changed after it was reviewed. Review the change again before saving it for the CLI."] };
  }

  const file = path.join(PROPOSALS_DIR, proposal.id + ".json");
  fs.mkdirSync(path.join(projectDir, PROPOSALS_DIR), { recursive: true });
  keepOutOfVersionControl(path.join(projectDir, PROPOSALS_DIR));
  fs.writeFileSync(path.join(projectDir, file), JSON.stringify(proposal, null, 2) + "\\n");
  return { ok: true, review: { proposal, saved: { file: file.split(path.sep).join("/"), command: viewProposalCommand(proposal.id) } } };
}
`;

export default writeViewProposalStore;
