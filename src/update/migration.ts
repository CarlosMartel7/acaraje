import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { UpdateConfig } from "./config";
import { MigrationSummary } from "./report";

// update-schema never migrates a database silently, and never invents a migration system: it
// reuses the project's own command, asks before running it, and accepts a migration the developer
// already ran. If a required migration is still outstanding, or fails, the update stops before the
// panel or lib/parsed-schema.ts move forward.

export type MigrationCommand = {
  command: string;
  // Where the command came from, for the report.
  source: "package.json script" | "Prisma migrations folder" | "Prisma db push workflow";
};

// Whether the database already matches the schema file.
export type DatabaseStatus =
  | { state: "in-sync" }
  | { state: "pending" }
  // Prisma couldn't tell (database unreachable, unsupported CLI), or raw SQL, which has no way to
  // compare a database with schema.sql.
  | { state: "unknown"; detail: string };

// Runs a shell command in the project. `inherit` shows its output (a migration the developer
// approved); otherwise output is captured (a read-only check).
export type CommandRunner = (command: string, options: { cwd: string; inherit: boolean }) => { exitCode: number | null; output: string };

export const runCommand: CommandRunner = (command, { cwd, inherit }) => {
  const result = spawnSync(command, { cwd, shell: true, stdio: inherit ? "inherit" : "pipe", encoding: "utf-8" });
  return { exitCode: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
};

// Scripts a project may name its migration after, most specific first.
const MIGRATION_SCRIPTS = ["db:migrate", "migrate", "migration:run", "migrate:dev", "db:push"];

function readScripts(baseDir: string): Record<string, string> {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(baseDir, "package.json"), "utf-8"));
    return pkg && typeof pkg.scripts === "object" && pkg.scripts ? pkg.scripts : {};
  } catch {
    return {};
  }
}

const relativeSchema = (config: UpdateConfig, baseDir: string) =>
  path.relative(baseDir, config.schemaFile).split(path.sep).join("/");

export function discoverMigrationCommand(config: UpdateConfig, baseDir: string = process.cwd()): MigrationCommand | undefined {
  const scripts = readScripts(baseDir);
  for (const name of MIGRATION_SCRIPTS) {
    const script = scripts[name];
    if (typeof script !== "string") continue;
    // Generated panels ship a Prisma `db:push` script even in raw SQL mode, where it can't work.
    if (config.orm === "pure-sql" && /\bprisma\b/.test(script)) continue;
    return { command: `npm run ${name}`, source: "package.json script" };
  }

  if (config.orm !== "prisma") return undefined;
  const schema = relativeSchema(config, baseDir);
  // Projects that keep migration files use them; panels set up by `acaraje init` use db push.
  return fs.existsSync(path.join(path.dirname(config.schemaFile), "migrations"))
    ? { command: `npx prisma migrate dev --schema ${schema}`, source: "Prisma migrations folder" }
    : { command: `npx prisma db push --schema ${schema}`, source: "Prisma db push workflow" };
}

// Read-only: compares the live database with the schema file. Only Prisma can do this.
export function checkDatabaseStatus(config: UpdateConfig, baseDir: string = process.cwd(), run: CommandRunner = runCommand): DatabaseStatus {
  if (config.orm !== "prisma") {
    return { state: "unknown", detail: "raw SQL projects have no tool to compare the database with schema.sql" };
  }
  const schema = relativeSchema(config, baseDir);
  let result: ReturnType<CommandRunner>;
  try {
    result = run(`npx prisma migrate diff --from-schema-datasource ${schema} --to-schema-datamodel ${schema} --exit-code`, {
      cwd: baseDir,
      inherit: false,
    });
  } catch (error) {
    return { state: "unknown", detail: (error as Error).message };
  }
  // `--exit-code`: 0 means no difference, 2 means the database differs from the schema.
  if (result.exitCode === 0) return { state: "in-sync" };
  if (result.exitCode === 2) return { state: "pending" };
  const lastLine = result.output.split("\n").filter(Boolean).pop();
  return { state: "unknown", detail: lastLine ?? `prisma migrate diff exited with ${result.exitCode}` };
}

export type MigrationAssessment = {
  required: boolean;
  status?: DatabaseStatus;
  command?: MigrationCommand;
};

// What the dry run and the update need to know before any decision: is a migration required by
// the schema change, is it already done, and which command would perform it.
export function assessMigration(
  config: UpdateConfig,
  hasSchemaChanges: boolean,
  baseDir: string = process.cwd(),
  run: CommandRunner = runCommand,
): MigrationAssessment {
  if (!hasSchemaChanges) return { required: false };
  return {
    required: true,
    status: checkDatabaseStatus(config, baseDir, run),
    command: discoverMigrationCommand(config, baseDir),
  };
}

export function migrationSummary(assessment: MigrationAssessment): MigrationSummary {
  if (!assessment.required) {
    return { required: false, lines: ["- No schema changes, so no migration is needed."] };
  }
  const { status, command } = assessment;
  const lines = ["- The schema changed, so the database must match it before the panel is updated."];
  if (status?.state === "in-sync") {
    lines.push("- The database already matches the schema: the migration was completed beforehand, so none will run.");
  } else if (status?.state === "pending") {
    lines.push("- The database does not match the schema yet.");
  } else if (status) {
    lines.push(`- Whether the database already matches could not be checked (${status.detail}).`);
  }
  if (status?.state !== "in-sync") {
    lines.push(
      command
        ? `- update-schema will offer to run \`${command.command}\` (${command.source}) and only runs it after you approve.`
        : "- No migration command was found. Run your project's migration yourself before updating; update-schema will ask whether it was applied.",
    );
  }
  return { required: status?.state !== "in-sync", lines };
}

// A yes/no question whose default is "no".
export type Ask = (message: string) => Promise<boolean>;

export type MigrationOutcome = { ok: true; message?: string } | { ok: false; message: string };

const ALREADY_APPLIED = "Has this migration already been applied to your database?";

// Makes sure a required migration is complete before the panel is updated: accepted when Prisma
// confirms the database already matches or the developer confirms they ran it; otherwise the
// project's command runs, only after explicit approval. Any other path stops the update.
export async function coordinateMigration(
  config: UpdateConfig,
  assessment: MigrationAssessment,
  ask: Ask,
  baseDir: string = process.cwd(),
  run: CommandRunner = runCommand,
): Promise<MigrationOutcome> {
  if (!assessment.required) return { ok: true };
  const { status, command } = assessment;
  if (status?.state === "in-sync") {
    return { ok: true, message: "The database already matches the schema, so no migration was run." };
  }

  const stopOutstanding = (why: string): MigrationOutcome => ({
    ok: false,
    message: `${why} The panel and lib/parsed-schema.ts were not changed. Run your migration, then run update-schema again.`,
  });

  if (!command) {
    // Raw SQL with no discoverable command: never guess one.
    const applied = await ask(`A database migration is required, and no migration command was found in this project.\n${ALREADY_APPLIED}`);
    return applied ? { ok: true, message: "Continuing with the migration you applied." } : stopOutstanding("The required migration is still outstanding.");
  }

  const approved = await ask(`A database migration is required.\nRun "${command.command}"?`);
  if (!approved) {
    // Declining to let Acaraje run it is fine when the developer already did it themselves.
    if (status?.state === "pending") return stopOutstanding("The database does not match the schema yet.");
    const applied = await ask(ALREADY_APPLIED);
    return applied ? { ok: true, message: "Continuing with the migration you applied." } : stopOutstanding("The required migration is still outstanding.");
  }

  const result = run(command.command, { cwd: baseDir, inherit: true });
  if (result.exitCode !== 0) {
    return { ok: false, message: `"${command.command}" failed (exit code ${result.exitCode}). The panel and lib/parsed-schema.ts were not changed.` };
  }

  // A command that exits cleanly isn't proof by itself; Prisma can confirm the result.
  if (config.orm === "prisma") {
    const after = checkDatabaseStatus(config, baseDir, run);
    if (after.state === "pending") {
      return { ok: false, message: `"${command.command}" finished, but the database still does not match the schema. The panel and lib/parsed-schema.ts were not changed.` };
    }
  }
  return { ok: true, message: `Ran "${command.command}".` };
}
