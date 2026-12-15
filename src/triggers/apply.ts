import { TRIGGERS_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-triggers";
import { ProjectScriptOptions, runProjectScript } from "../shared/project-script";
import { UpdateConfig } from "../update/config";
import { CommandRunner } from "../update/migration";
import { ApplyResult, checkPrismaDatasource, checkPreparedMigration, executeWithPrisma, isTransactional, recordPrismaMigration } from "../shared/sql-migration";
import { TRIGGERS_SCRIPT, inspectTriggerCatalog, redactCredentials, refreshParsedTriggers } from "./inspect";
import { migrationSql, PreparedMigration } from "./proposal-file";

// Applying a saved trigger proposal, in the order `acaraje triggers` follows: check it against the
// catalog read just now, run its statements (only after the developer confirmed), then read the
// catalog again and confirm what changed. Every database access goes through the project: its
// scripts/acaraje-triggers.ts (the panel's own client and checks) or its own Prisma CLI.

export type Runners = ProjectScriptOptions & { runCommand?: CommandRunner };

export type ProposalCheck =
  | { ok: true; catalog: Triggers.Catalog; target: Triggers.ProposalTarget }
  | { ok: false; problems: string[]; reviewAgain: boolean };

type CheckResult = { ok: true; target?: Triggers.ProposalTarget; check: { ok: true } | { ok: false; problems: string[] } } | { ok: false; error: string };

/**
 * Reads the installed triggers and asks the panel's lib/triggers/verify.ts whether the proposal
 * still applies there: intact, for this panel and database, against unchanged triggers.
 * `reviewAgain` is false when the check itself couldn't run (an unreachable database, say).
 */
export function checkSavedProposal(proposal: Triggers.Proposal, options: Runners = {}): ProposalCheck {
  const baseDir = options.baseDir ?? process.cwd();
  const inspection = inspectTriggerCatalog(proposal.target.dialect, options);
  if (!inspection.ok) return { ok: false, problems: [`The installed triggers couldn't be read: ${inspection.error}`], reviewAgain: false };
  const result = runProjectScript<CheckResult>(TRIGGERS_SCRIPT, TRIGGERS_SCRIPT_RESULT_MARKER, "check", {
    ...options,
    input: JSON.stringify({ proposal, catalog: inspection.catalog }),
  });
  if (!result.ok) return { ok: false, problems: [redactCredentials(result.error, baseDir)], reviewAgain: false };
  if (!result.check.ok) return { ok: false, problems: result.check.problems, reviewAgain: true };
  return { ok: true, catalog: inspection.catalog, target: result.target! };
}

export { isTransactional, recordPrismaMigration };
export type { ApplyResult };

/** The normal Prisma client and Prisma's schema engine must use the same datasource. */
export const checkPrismaTriggerDatasource = checkPrismaDatasource;

type ScriptApply = { ok: true; executed: number } | { ok: false; error: string; executed?: number };

/**
 * Runs the proposal's statements. Prisma panels use the project's `prisma db execute`, which runs
 * them as a script (MySQL refuses trigger DDL as a prepared statement, which Prisma's raw queries
 * use); raw SQL panels use scripts/acaraje-triggers.ts apply. Both wrap the statements in one
 * transaction where the database allows it.
 */
export function applyProposal(config: UpdateConfig, proposal: Triggers.Proposal, prepared: PreparedMigration, options: Runners = {}): ApplyResult {
  const baseDir = options.baseDir ?? process.cwd();
  const transactional = isTransactional(proposal.target.dialect);

  // Both adapters must run exactly the proposal the operator reviewed.
  const body = migrationSql(proposal);
  const intact = checkPreparedMigration(prepared, body, baseDir);
  if (!intact.ok) return intact;

  if (config.orm === "pure-sql") {
    const result = runProjectScript<ScriptApply>(TRIGGERS_SCRIPT, TRIGGERS_SCRIPT_RESULT_MARKER, "apply", {
      ...options,
      input: JSON.stringify({ statements: proposal.statements, transactional }),
    });
    return result.ok ? { ok: true } : { ok: false, error: redactCredentials(result.error, baseDir) };
  }
  return executeWithPrisma(config, proposal.id, body, transactional, { baseDir, runCommand: options.runCommand });
}

export type Confirmation = { state: "applied" | "not-applied" | "partial"; confirmed: string[]; missing: string[] };

export type ConfirmResult = { ok: true; confirmation: Confirmation; catalog: Triggers.Catalog } | { ok: false; error: string };

/**
 * Reads the catalog after applying, records it in lib/parsed-triggers.ts (whatever the outcome:
 * the panel shows what is actually installed) and asks the panel which expected changes it shows.
 */
export function confirmProposal(proposal: Triggers.Proposal, options: Runners & { now?: () => Date } = {}): ConfirmResult {
  const baseDir = options.baseDir ?? process.cwd();
  const refreshed = refreshParsedTriggers(proposal.target.dialect, options);
  if (!refreshed.ok) return { ok: false, error: refreshed.error };
  const result = runProjectScript<{ ok: true; confirmation: Confirmation } | { ok: false; error: string }>(TRIGGERS_SCRIPT, TRIGGERS_SCRIPT_RESULT_MARKER, "confirm", {
    ...options,
    input: JSON.stringify({ proposal, catalog: refreshed.catalog }),
  });
  if (!result.ok) return { ok: false, error: redactCredentials(result.error, baseDir) };
  return { ok: true, confirmation: result.confirmation, catalog: refreshed.catalog };
}
