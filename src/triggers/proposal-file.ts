import fs from "fs";
import path from "path";
import { z } from "zod";

import { UpdateConfig } from "../update/config";
import { TRIGGER_DIALECTS } from "./catalog";

// The CLI's side of a saved trigger proposal: reading .acaraje/trigger-proposals/<id>.json, which
// the panel wrote, and the migration file `acaraje triggers prepare` writes from it. The panel's
// lib/triggers/verify.ts decides whether the proposal is intact and still applies; this only reads
// what the CLI shows and runs.

export const PROPOSALS_DIR = path.join(".acaraje", "trigger-proposals");

const PROPOSAL_ID = /^[0-9a-f]{16}$/;

// What the CLI itself relies on. The rest of the proposal is passed on to the panel's checks as is.
const proposalFile = z
  .object({
    format: z.literal(1),
    id: z.string().regex(PROPOSAL_ID),
    kind: z.enum(["general", "audit"]),
    project: z.string(),
    target: z.object({ dialect: z.enum(TRIGGER_DIALECTS), database: z.string() }),
    operation: z.string(),
    statements: z.array(z.string().min(1)).min(1),
    notes: z.array(z.string()),
  })
  .passthrough();

export type ProposalRead = { ok: true; proposal: Triggers.Proposal } | { ok: false; error: string };

export function readProposal(id: string, baseDir: string = process.cwd()): ProposalRead {
  if (!PROPOSAL_ID.test(id)) return { ok: false, error: `"${id}" isn't a proposal id: the panel gives 16 hexadecimal digits.` };
  const file = path.join(PROPOSALS_DIR, `${id}.json`);
  let text: string;
  try {
    text = fs.readFileSync(path.join(baseDir, file), "utf-8");
  } catch {
    return { ok: false, error: `There is no saved proposal ${id} (${file.split(path.sep).join("/")}). Review the change in the panel and save it for the CLI first.` };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: `${file} isn't valid JSON.` };
  }
  const parsed = proposalFile.safeParse(value);
  if (!parsed.success) return { ok: false, error: `${file} isn't a trigger proposal this version of Acaraje reads.` };
  if (parsed.data.id !== id) return { ok: false, error: `${file} holds proposal ${parsed.data.id}, not ${id}.` };
  return { ok: true, proposal: parsed.data as unknown as Triggers.Proposal };
}

/** The change in a few words, e.g. "Edit trigger touch on User" or "Enable audit capture on Post". */
export function describeProposal(proposal: Triggers.Proposal): string {
  if (proposal.kind === "audit") {
    const verb = { enable: "Enable", edit: "Change", disable: "Disable" }[proposal.operation];
    return `${verb} audit capture on ${proposal.table.name}`;
  }
  const verb = { create: "Create", edit: "Edit", remove: "Remove" }[proposal.operation];
  return `${verb} trigger ${proposal.trigger.name} on ${proposal.trigger.table}`;
}

// --- Migration files --------------------------------------------------------------------------

export type PreparedMigration = {
  /** Project-relative path of the SQL file, with forward slashes. */
  file: string;
  /** The Prisma migration's name (its folder) when the project keeps Prisma migrations. */
  prismaMigration: string | null;
};

const migrationName = (id: string, now: Date) =>
  `${now.toISOString().replace(/[-:T]/g, "").slice(0, 14)}_acaraje_triggers_${id}`;

/**
 * Where trigger migrations go: a Prisma migration in prisma/migrations when the project keeps them,
 * so every database that runs the project's migrations gets it; otherwise a SQL file in a
 * trigger-migrations folder next to the schema, for the project's own workflow.
 */
function migrationsDir(config: UpdateConfig): { dir: string; prisma: boolean } {
  const schemaDir = path.dirname(config.schemaFile);
  const prismaMigrations = path.join(schemaDir, "migrations");
  if (config.orm === "prisma" && fs.existsSync(prismaMigrations)) return { dir: prismaMigrations, prisma: true };
  return { dir: path.join(schemaDir, "trigger-migrations"), prisma: false };
}

const relative = (baseDir: string, file: string) => path.relative(baseDir, file).split(path.sep).join("/");

/** The migration `acaraje triggers prepare` already wrote for this proposal, if any. */
export function findPreparedMigration(config: UpdateConfig, id: string, baseDir: string = process.cwd()): PreparedMigration | undefined {
  const { dir, prisma } = migrationsDir(config);
  if (!fs.existsSync(dir)) return undefined;
  const suffix = `_acaraje_triggers_${id}`;
  for (const entry of fs.readdirSync(dir).sort()) {
    if (prisma && entry.endsWith(suffix) && fs.existsSync(path.join(dir, entry, "migration.sql"))) {
      return { file: relative(baseDir, path.join(dir, entry, "migration.sql")), prismaMigration: entry };
    }
    if (!prisma && entry.endsWith(`${suffix}.sql`)) return { file: relative(baseDir, path.join(dir, entry)), prismaMigration: null };
  }
  return undefined;
}

/** The SQL file for a proposal: its statements, each ending with a semicolon, under a header saying what it is. */
export function migrationSql(proposal: Triggers.Proposal): string {
  const header = [
    `-- Generated by \`acaraje triggers prepare ${proposal.id}\`: ${describeProposal(proposal)}.`,
    `-- Reviewed in the ${proposal.project} panel for ${proposal.target.dialect} · ${proposal.target.database}.`,
  ];
  if (proposal.target.dialect === "mysql") {
    header.push("-- Each statement is complete as written: run it through a driver or `prisma db execute`; with the mysql", "-- client, set a DELIMITER around each CREATE TRIGGER.");
  }
  return `${header.join("\n")}\n\n${proposal.statements.map((statement) => `${statement};`).join("\n\n")}\n`;
}

/** Writes the proposal's migration, unless one was already prepared for it. */
export function writeMigration(
  config: UpdateConfig,
  proposal: Triggers.Proposal,
  { baseDir = process.cwd(), now = new Date() }: { baseDir?: string; now?: Date } = {},
): PreparedMigration & { created: boolean } {
  const existing = findPreparedMigration(config, proposal.id, baseDir);
  if (existing) return { ...existing, created: false };
  const { dir, prisma } = migrationsDir(config);
  const name = migrationName(proposal.id, now);
  const file = prisma ? path.join(dir, name, "migration.sql") : path.join(dir, `${name}.sql`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, migrationSql(proposal));
  return { file: relative(baseDir, file), prismaMigration: prisma ? name : null, created: true };
}
