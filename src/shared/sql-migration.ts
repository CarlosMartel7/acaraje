import fs from "fs";
import os from "os";
import path from "path";

import { redactCredentials } from "../metadata/inspect";
import { UpdateConfig } from "../update/config";
import { CommandRunner, prismaInvocation, runCommand } from "../update/migration";

// What every SQL change reviewed in the panel shares once the CLI takes it over (trigger changes,
// view changes): the migration file `acaraje <kind> prepare` writes, and the Prisma CLI calls
// `apply` runs. Where migrations go: a Prisma migration in prisma/migrations when the project keeps
// them, so every database that runs the project's migrations gets it; otherwise a SQL file in a
// `<kind>-migrations` folder next to the schema, for the project's own workflow.

/** A kind of reviewed change: "triggers" writes `..._acaraje_triggers_<id>` into trigger-migrations/. */
export type MigrationKind = { tag: string; folder: string };

export type PreparedMigration = {
  /** Project-relative path of the SQL file, with forward slashes. */
  file: string;
  /** The Prisma migration's name (its folder) when the project keeps Prisma migrations. */
  prismaMigration: string | null;
};

export type ApplyResult = { ok: true } | { ok: false; error: string };

const relative = (baseDir: string, file: string) => path.relative(baseDir, file).split(path.sep).join("/");

const migrationName = (kind: MigrationKind, id: string, now: Date) =>
  `${now.toISOString().replace(/[-:T]/g, "").slice(0, 14)}_acaraje_${kind.tag}_${id}`;

function migrationsDir(config: UpdateConfig, kind: MigrationKind): { dir: string; prisma: boolean } {
  const schemaDir = path.dirname(config.schemaFile);
  const prismaMigrations = path.join(schemaDir, "migrations");
  if (config.orm === "prisma" && fs.existsSync(prismaMigrations)) return { dir: prismaMigrations, prisma: true };
  return { dir: path.join(schemaDir, kind.folder), prisma: false };
}

/** The migration `prepare` already wrote for this proposal, if any. */
export function findPreparedMigration(config: UpdateConfig, kind: MigrationKind, id: string, baseDir: string = process.cwd()): PreparedMigration | undefined {
  const { dir, prisma } = migrationsDir(config, kind);
  if (!fs.existsSync(dir)) return undefined;
  const suffix = `_acaraje_${kind.tag}_${id}`;
  for (const entry of fs.readdirSync(dir).sort()) {
    if (prisma && entry.endsWith(suffix) && fs.existsSync(path.join(dir, entry, "migration.sql"))) {
      return { file: relative(baseDir, path.join(dir, entry, "migration.sql")), prismaMigration: entry };
    }
    if (!prisma && entry.endsWith(`${suffix}.sql`)) return { file: relative(baseDir, path.join(dir, entry)), prismaMigration: null };
  }
  return undefined;
}

/** Writes a proposal's migration (`body`), unless one was already prepared for it. */
export function writeMigrationFile(
  config: UpdateConfig,
  kind: MigrationKind,
  id: string,
  body: string,
  { baseDir = process.cwd(), now = new Date() }: { baseDir?: string; now?: Date } = {},
): PreparedMigration & { created: boolean } {
  const existing = findPreparedMigration(config, kind, id, baseDir);
  if (existing) return { ...existing, created: false };
  const { dir, prisma } = migrationsDir(config, kind);
  const name = migrationName(kind, id, now);
  const file = prisma ? path.join(dir, name, "migration.sql") : path.join(dir, `${name}.sql`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
  return { file: relative(baseDir, file), prismaMigration: prisma ? name : null, created: true };
}

/** Whether the prepared migration is still exactly the reviewed change: nothing else may run. */
export function checkPreparedMigration(prepared: PreparedMigration, body: string, baseDir: string = process.cwd()): ApplyResult {
  try {
    if (fs.readFileSync(path.join(baseDir, prepared.file), "utf-8") !== body) {
      return { ok: false, error: "The prepared migration differs from the reviewed proposal. Review and prepare it again." };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "The prepared migration cannot be read. Prepare the proposal again." };
  }
}

/** PostgreSQL and SQLite roll DDL back with the transaction; MySQL commits each statement. */
export const isTransactional = (dialect: SchemaMetadata.Dialect) => dialect !== "mysql";

/** The normal Prisma client and Prisma's schema engine must use the same datasource. */
export function checkPrismaDatasource(config: UpdateConfig): ApplyResult {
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

/**
 * Runs a migration's SQL through the project's `prisma db execute`, which runs it as a script
 * (MySQL refuses some DDL as a prepared statement, which Prisma's raw queries use), in one
 * transaction when the database allows it.
 */
export function executeWithPrisma(
  config: UpdateConfig,
  id: string,
  body: string,
  transactional: boolean,
  { baseDir = process.cwd(), runCommand: run = runCommand }: { baseDir?: string; runCommand?: CommandRunner } = {},
): ApplyResult {
  const datasource = checkPrismaDatasource(config);
  if (!datasource.ok) return datasource;
  const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-sql-"));
  try {
    const script = path.join(scriptDir, `${id}.sql`);
    fs.writeFileSync(script, transactional ? `BEGIN;\n\n${body}\nCOMMIT;\n` : body);
    const schema = relative(baseDir, config.schemaFile);
    const invocation = prismaInvocation(baseDir, ["db", "execute", "--file", script, "--schema", schema]);
    if (!invocation) return { ok: false, error: "the Prisma CLI is not installed in this project's node_modules; run npm install" };
    const result = run(invocation, { cwd: baseDir, inherit: false });
    if (result.exitCode === 0) return { ok: true };
    return { ok: false, error: redactCredentials(result.output || `prisma db execute exited with code ${result.exitCode}`, baseDir) };
  } finally {
    fs.rmSync(scriptDir, { recursive: true, force: true });
  }
}

/**
 * Tells Prisma Migrate a migration already ran on this database, so `prisma migrate dev` and
 * `deploy` don't run it again here while every other database still gets it.
 */
export function recordPrismaMigration(
  config: UpdateConfig,
  name: string,
  { baseDir = process.cwd(), runCommand: run = runCommand }: { baseDir?: string; runCommand?: CommandRunner } = {},
): ApplyResult {
  const schema = relative(baseDir, config.schemaFile);
  const invocation = prismaInvocation(baseDir, ["migrate", "resolve", "--applied", name, "--schema", schema]);
  if (!invocation) return { ok: false, error: "the Prisma CLI is not installed in this project's node_modules" };
  const result = run(invocation, { cwd: baseDir, inherit: false });
  return result.exitCode === 0 ? { ok: true } : { ok: false, error: redactCredentials(result.output || `prisma migrate resolve exited with code ${result.exitCode}`, baseDir) };
}
