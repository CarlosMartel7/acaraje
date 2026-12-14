/**
 * A project whose view changes run against a real SQLite database (node:sqlite), for the
 * `acaraje views` tests: only the project's processes are stand-ins. scripts/acaraje-catalog.ts runs
 * the real catalog queries, scripts/acaraje-views.ts is answered by the generated panel modules it
 * would load (lib/views/verify.ts, lib/triggers/target.ts) and the project's Prisma CLI by a function
 * that runs the SQL file it is given. A test may replace `inspect` to make the catalog read fail.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { Prompts } from "../../src/commands/triggers";
import { runViews } from "../../src/commands/views";
import { CATALOG_QUERIES, QueryResults, normalizeCatalog } from "../../src/metadata/catalog";
import { writeCatalogScriptFile } from "../../src/metadata/inspect";
import { NodeRunner } from "../../src/shared/project-script";
import { generateTriggers } from "../../src/steps/generate-triggers";
import { generateViews } from "../../src/steps/generate-views";
import { UpdateConfig } from "../../src/update/config";
import { CommandRunner } from "../../src/update/migration";
import { CATALOG_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-catalog";
import { VIEWS_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-views";
import { loadGeneratedModule } from "./generated-module";
import { installFakePrismaCli } from "./generated-project";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite");

const tmpDirs: string[] = [];

/** Removes every project made so far (call it from afterAll). */
export function cleanupViewProjects(): void {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

export const DDL = `
CREATE TABLE User (id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE VIEW base AS SELECT id, email FROM User;
CREATE VIEW reader AS SELECT email FROM base;
CREATE VIEW lonely AS SELECT id FROM User WHERE active = 1;
`;
export const DATABASE_URL = "file:./dev.db";
export const NOW = new Date("2026-12-12T12:34:56Z");

export type Project = {
  dir: string;
  db: any;
  config: UpdateConfig;
  calls: string[];
  run: NodeRunner;
  runCommand: CommandRunner;
  databaseUrl: string;
  /** The raw catalog results scripts/acaraje-catalog.ts would print; replace it to simulate a failed read. */
  inspect: () => QueryResults;
};

/** The catalog the generated scripts/acaraje-catalog.ts would read, from the same SELECTs. */
export function catalogOf(db: any): SchemaMetadata.Catalog {
  const results: QueryResults = {};
  for (const [name, query] of Object.entries(CATALOG_QUERIES.sqlite)) {
    let result: { rows: unknown[] } | { error: string } = { error: "no candidate ran" };
    for (const sql of query.sql) {
      try {
        result = { rows: db.prepare(sql).all() };
        break;
      } catch (error) {
        result = { error: (error as Error).message };
      }
    }
    results[name] = result;
  }
  const normalized = normalizeCatalog("sqlite", results);
  if (!normalized.ok) throw new Error(normalized.error);
  return normalized.catalog;
}

export function project({ orm = "pure-sql", prismaMigrations = false, ddl = DDL }: { orm?: "prisma" | "pure-sql"; prismaMigrations?: boolean; ddl?: string } = {}): Project {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-view-apply-"));
  tmpDirs.push(dir);
  generateTriggers("Acaraje", "sqlite", orm, dir);
  generateViews("Acaraje", "rest", orm, dir);
  writeCatalogScriptFile("sqlite", orm, dir);
  fs.mkdirSync(path.join(dir, "node_modules", "tsx", "dist"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "package.json"), JSON.stringify({ bin: { tsx: "./dist/cli.mjs" } }));
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), "");
  if (orm === "prisma") installFakePrismaCli(dir);
  const schemaFile = path.join(dir, orm === "prisma" ? "prisma/schema.prisma" : "database/schema.sql");
  fs.mkdirSync(path.dirname(schemaFile), { recursive: true });
  fs.writeFileSync(schemaFile, orm === "prisma" ? 'datasource db {\n  provider = "sqlite"\n  url = env("DATABASE_URL")\n}\n' : "");
  if (prismaMigrations) fs.mkdirSync(path.join(dir, "prisma", "migrations"), { recursive: true });

  const db = new DatabaseSync(path.join(dir, "dev.db"));
  db.exec(ddl);

  const p: Project = {
    dir,
    db,
    config: { design: {} as any, panelName: "Acaraje", api: "rest", orm, schemaFile, protectedRoutes: [] },
    calls: [],
    databaseUrl: DATABASE_URL,
    run: () => {
      throw new Error("replaced below");
    },
    runCommand: () => {
      throw new Error("replaced below");
    },
    inspect: () => {
      const results: QueryResults = {};
      for (const [name, query] of Object.entries(CATALOG_QUERIES.sqlite)) {
        try {
          results[name] = { rows: db.prepare(query.sql[0]).all() };
        } catch (error) {
          results[name] = { error: (error as Error).message };
        }
      }
      return results;
    },
  };
  const answer = (marker: string, result: unknown) => ({ exitCode: 0, stdout: `noise\n${marker}${JSON.stringify(result)}\n`, stderr: "" });
  p.run = (args, { input }) => {
    const script = path.basename(args[1]);
    const command = args[2];
    p.calls.push(`${script} ${command}`);
    const payload = input ? JSON.parse(input) : {};
    if (script === "acaraje-catalog.ts" && command === "inspect") {
      return answer(CATALOG_SCRIPT_RESULT_MARKER, { ok: true, dialect: "sqlite", results: p.inspect() });
    }
    if (script !== "acaraje-views.ts") throw new Error(`unexpected script ${script}`);
    if (command === "check") {
      const { checkViewProposal } = loadGeneratedModule(dir, "lib/views/verify.ts");
      const target = loadGeneratedModule(dir, "lib/triggers/target.ts").describeTarget(p.databaseUrl, "sqlite", dir);
      return answer(VIEWS_SCRIPT_RESULT_MARKER, { ok: true, target: target.target, check: checkViewProposal(payload.proposal, { catalog: payload.catalog, target: target.target }) });
    }
    if (command === "confirm") {
      const { confirmViewProposal } = loadGeneratedModule(dir, "lib/views/verify.ts");
      return answer(VIEWS_SCRIPT_RESULT_MARKER, { ok: true, confirmation: confirmViewProposal(payload.proposal, payload.catalog) });
    }
    if (command === "apply") {
      const statements: string[] = payload.statements;
      if (payload.transactional) db.exec("BEGIN");
      try {
        for (const statement of statements) db.exec(statement);
        if (payload.transactional) db.exec("COMMIT");
        return answer(VIEWS_SCRIPT_RESULT_MARKER, { ok: true, executed: statements.length });
      } catch (error) {
        if (payload.transactional) db.exec("ROLLBACK");
        return answer(VIEWS_SCRIPT_RESULT_MARKER, { ok: false, error: (error as Error).message, executed: 0 });
      }
    }
    throw new Error(`unexpected script command ${command}`);
  };
  p.runCommand = (invocation) => {
    const args = invocation.args.slice(1);
    p.calls.push(`prisma ${args.slice(0, 2).join(" ")}`);
    if (args[0] === "db" && args[1] === "execute") {
      try {
        db.exec(fs.readFileSync(args[args.indexOf("--file") + 1], "utf-8"));
        return { exitCode: 0, output: "Script executed successfully." };
      } catch (error) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // No transaction was open.
        }
        return { exitCode: 1, output: (error as Error).message };
      }
    }
    if (args[0] === "migrate" && args[1] === "resolve") return { exitCode: 0, output: "Migration marked as applied." };
    return { exitCode: 1, output: "unexpected" };
  };
  return p;
}

/** Reviews and saves a change in the panel's SQL manager, against the database's current views. */
export function save(p: Project, input: Views.ProposalInput): string {
  const catalog = catalogOf(p.db);
  const { prepareViewProposal } = loadGeneratedModule(p.dir, "lib/views/proposal-store.ts", {
    "@/lib/views/catalog": { verifiedViews: () => ({ verifiedAt: "2026-12-12T10:00:00.000Z", dialect: "sqlite", views: catalog.views }) },
    "@/lib/parsed-schema": { schemaMetadata: { tables: catalog.tables.map((table) => ({ schema: table.schema, name: table.name })) } },
    "@/lib/views/exposure": { localPanel: () => true },
  });
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = DATABASE_URL;
  try {
    const outcome = prepareViewProposal({ input, save: true }, { projectDir: p.dir });
    if (!outcome.ok) throw new Error(outcome.errors.join(" "));
    return outcome.review.proposal.id;
  } finally {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
}

export function prompts(answer = true) {
  const log: string[] = [];
  const asked: string[] = [];
  const value: Prompts = {
    ask: async (message) => {
      asked.push(message);
      return answer;
    },
    note: (message) => log.push(message),
    info: (message) => log.push(message),
    warn: (message) => log.push(`WARN ${message}`),
    success: (message) => log.push(message),
  };
  return { value, log, asked };
}

export const viewNames = (p: Project) => p.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name`).all().map((row: any) => row.name);
export const viewSql = (p: Project, name: string) => p.db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'view' AND name = ?`).get(name)?.sql;

export function go(p: Project, action: "prepare" | "apply", id: string, ui = prompts(), options = {}) {
  return runViews(action, id, options, { config: p.config, prompts: ui.value, runners: { baseDir: p.dir, run: p.run, runCommand: p.runCommand, now: () => NOW } });
}
