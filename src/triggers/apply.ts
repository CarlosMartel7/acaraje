import fs from "fs";
import os from "os";
import path from "path";

import { TRIGGERS_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-triggers";
import { ProjectScriptOptions, runProjectScript } from "../shared/project-script";
import { UpdateConfig } from "../update/config";
import { CommandRunner, prismaInvocation, runCommand } from "../update/migration";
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

/** PostgreSQL and SQLite roll trigger DDL back with the transaction; MySQL commits each statement. */
export const isTransactional = (dialect: Triggers.Dialect) => dialect !== "mysql";

export type ApplyResult = { ok: true } | { ok: false; error: string };

/** The normal Prisma client and Prisma's schema engine must use the same datasource. */
export function checkPrismaTriggerDatasource(config: UpdateConfig): ApplyResult {
  let source: string;
  try {
    source = fs.readFileSync(config.schemaFile, "utf-8");
  } catch {
    return { ok: false, error: "Cannot read the Prisma datasource for this migration." };
  }
  const datasources = [...source.matchAll(/^\s*datasource\s+\w+\s*\{([^}]+)\}/gm)];
  const datasource = datasources.length === 1 ? datasources[0][1] : "";
  const settings = datasource.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("//"));
  const standard = settings.length === 2 &&
    settings.some((line) => /^provider\s*=\s*"(postgresql|sqlite|mysql)"\s*(?:\/\/.*)?$/.test(line)) &&
    settings.some((line) => /^url\s*=\s*env\(\s*"DATABASE_URL"\s*\)\s*(?:\/\/.*)?$/.test(line));
  return standard
    ? { ok: true }
    : { ok: false, error: "The Prisma datasource must use DATABASE_URL without a separate directUrl or additional datasource settings for guided apply. You can prepare the SQL and apply it through your project's migration workflow." };
}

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
  const migration = path.join(baseDir, prepared.file);
  try {
    if (fs.readFileSync(migration, "utf-8") !== body) {
      return { ok: false, error: "The prepared migration differs from the reviewed proposal. Review and prepare it again." };
    }
  } catch {
    return { ok: false, error: "The prepared migration cannot be read. Prepare the proposal again." };
  }

  if (config.orm === "pure-sql") {
    const result = runProjectScript<ScriptApply>(TRIGGERS_SCRIPT, TRIGGERS_SCRIPT_RESULT_MARKER, "apply", {
      ...options,
      input: JSON.stringify({ statements: proposal.statements, transactional }),
    });
    return result.ok ? { ok: true } : { ok: false, error: redactCredentials(result.error, baseDir) };
  }

  const datasource = checkPrismaTriggerDatasource(config);
  if (!datasource.ok) return datasource;
  const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-triggers-"));
  try {
    const script = path.join(scriptDir, `${proposal.id}.sql`);
    fs.writeFileSync(script, transactional ? `BEGIN;\n\n${body}\nCOMMIT;\n` : body);
    const schema = path.relative(baseDir, config.schemaFile).split(path.sep).join("/");
    const invocation = prismaInvocation(baseDir, ["db", "execute", "--file", script, "--schema", schema]);
    if (!invocation) return { ok: false, error: "the Prisma CLI is not installed in this project's node_modules; run npm install" };
    const result = (options.runCommand ?? runCommand)(invocation, { cwd: baseDir, inherit: false });
    if (result.exitCode === 0) return { ok: true };
    return { ok: false, error: redactCredentials(result.output || `prisma db execute exited with code ${result.exitCode}`, baseDir) };
  } finally {
    fs.rmSync(scriptDir, { recursive: true, force: true });
  }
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

/**
 * Tells Prisma Migrate the trigger migration already ran on this database, so `prisma migrate
 * dev` and `deploy` don't run it again here while every other database still gets it.
 */
export function recordPrismaMigration(config: UpdateConfig, name: string, options: Runners = {}): ApplyResult {
  const baseDir = options.baseDir ?? process.cwd();
  const schema = path.relative(baseDir, config.schemaFile).split(path.sep).join("/");
  const invocation = prismaInvocation(baseDir, ["migrate", "resolve", "--applied", name, "--schema", schema]);
  if (!invocation) return { ok: false, error: "the Prisma CLI is not installed in this project's node_modules" };
  const result = (options.runCommand ?? runCommand)(invocation, { cwd: baseDir, inherit: false });
  return result.exitCode === 0 ? { ok: true } : { ok: false, error: redactCredentials(result.output || `prisma migrate resolve exited with code ${result.exitCode}`, baseDir) };
}
