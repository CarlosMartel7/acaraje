import { VIEWS_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-views";
import { inspectCatalog, redactCredentials } from "../metadata/inspect";
import { ProjectScriptOptions, runProjectScript } from "../shared/project-script";
import { ApplyResult, PreparedMigration, checkPreparedMigration, executeWithPrisma, isTransactional } from "../shared/sql-migration";
import { VIEWS_SCRIPT } from "../steps/generate-views";
import { UpdateConfig } from "../update/config";
import { CommandRunner } from "../update/migration";
import { publishVerifiedViews } from "./parsed-views";
import { viewMigrationSql } from "./proposal-file";
import { keptViews, unreadableViews } from "./sync";

// Applying a saved view proposal, in the order `acaraje views` follows: check it against the
// catalog read just now, run its statements (only after the developer confirmed), then read the
// catalog again, record the views the panel shows and confirm what changed. Every database access
// goes through the project: scripts/acaraje-catalog.ts reads the catalog, scripts/acaraje-views.ts
// runs the panel's checks (and a raw SQL panel's statements), and Prisma panels run SQL through their
// own Prisma CLI.

export type Runners = ProjectScriptOptions & { runCommand?: CommandRunner; catalogScript?: string };

export type ViewProposalCheck =
  | { ok: true; catalog: SchemaMetadata.Catalog; target: Views.ProposalTarget }
  | { ok: false; problems: string[]; reviewAgain: boolean };

type CheckResult = { ok: true; target?: Views.ProposalTarget; check: { ok: true } | { ok: false; problems: string[] } } | { ok: false; error: string };

const readCatalog = (dialect: SchemaMetadata.Dialect, { catalogScript, ...options }: Runners) =>
  inspectCatalog(dialect, catalogScript ? { ...options, script: catalogScript } : options);

/**
 * Reads the installed views and asks the panel's lib/views/verify.ts whether the proposal still
 * applies there. `reviewAgain` is false when the check itself couldn't run (an unreachable database).
 */
export function checkSavedViewProposal(proposal: Views.Proposal, options: Runners = {}): ViewProposalCheck {
  const baseDir = options.baseDir ?? process.cwd();
  const inspection = readCatalog(proposal.target.dialect, options);
  if (!inspection.ok) return { ok: false, problems: [`The installed views couldn't be read: ${inspection.error}`], reviewAgain: false };
  const result = runProjectScript<CheckResult>(VIEWS_SCRIPT, VIEWS_SCRIPT_RESULT_MARKER, "check", {
    ...options,
    input: JSON.stringify({ proposal, catalog: inspection.catalog }),
  });
  if (!result.ok) return { ok: false, problems: [redactCredentials(result.error, baseDir)], reviewAgain: false };
  if (!result.check.ok) return { ok: false, problems: result.check.problems, reviewAgain: true };
  return { ok: true, catalog: inspection.catalog, target: result.target! };
}

type ScriptApply = { ok: true; executed: number } | { ok: false; error: string; executed?: number };

/**
 * Runs the proposal's statements, exactly as the prepared migration holds them: raw SQL panels
 * through scripts/acaraje-views.ts apply, Prisma panels through `prisma db execute`. Both wrap the
 * statements in one transaction where the database allows it.
 */
export function applyViewProposal(config: UpdateConfig, proposal: Views.Proposal, prepared: PreparedMigration, options: Runners = {}): ApplyResult {
  const baseDir = options.baseDir ?? process.cwd();
  const transactional = isTransactional(proposal.target.dialect);
  const body = viewMigrationSql(proposal);
  const intact = checkPreparedMigration(prepared, body, baseDir);
  if (!intact.ok) return intact;

  if (config.orm === "pure-sql") {
    const result = runProjectScript<ScriptApply>(VIEWS_SCRIPT, VIEWS_SCRIPT_RESULT_MARKER, "apply", {
      ...options,
      input: JSON.stringify({ statements: proposal.statements, transactional }),
    });
    return result.ok ? { ok: true } : { ok: false, error: redactCredentials(result.error, baseDir) };
  }
  return executeWithPrisma(config, proposal.id, body, transactional, { baseDir, runCommand: options.runCommand });
}

export type ViewConfirmation = { state: "applied" | "not-applied" | "partial"; confirmed: string[]; missing: string[] };

export type ConfirmViewResult =
  | { ok: true; confirmation: ViewConfirmation; recorded: { ok: true } | { ok: false; error: string } }
  | { ok: false; error: string; kept: ReturnType<typeof keptViews> };

/**
 * Reads the catalog after applying, records its views in lib/parsed-views.ts (whatever the outcome:
 * the panel shows what is actually installed) and asks the panel whether it shows the change. A read
 * that fails or doesn't list the views confirms nothing and records nothing, like `views sync`: the
 * panel keeps the last verified views (`kept`).
 */
export function confirmViewChange(proposal: Views.Proposal, options: Runners & { now?: () => Date } = {}): ConfirmViewResult {
  const baseDir = options.baseDir ?? process.cwd();
  const inspection = readCatalog(proposal.target.dialect, options);
  if (!inspection.ok) return { ok: false, error: inspection.error, kept: keptViews(baseDir) };
  if (inspection.catalog.views === null) return { ok: false, error: unreadableViews(inspection.catalog), kept: keptViews(baseDir) };
  const published = publishVerifiedViews(inspection.catalog, { baseDir, now: options.now?.() });
  const result = runProjectScript<{ ok: true; confirmation: ViewConfirmation } | { ok: false; error: string }>(VIEWS_SCRIPT, VIEWS_SCRIPT_RESULT_MARKER, "confirm", {
    ...options,
    input: JSON.stringify({ proposal, catalog: inspection.catalog }),
  });
  if (!result.ok) return { ok: false, error: redactCredentials(result.error, baseDir), kept: keptViews(baseDir) };
  return { ok: true, confirmation: result.confirmation, recorded: published.ok ? { ok: true } : { ok: false, error: published.error } };
}
