/**
 * `acaraje views prepare` and `apply`: a view change saved by the panel's local SQL manager becomes a
 * migration file, and is applied only after a separate confirmation and a fresh check that the
 * database still holds what was reviewed. Nothing cascades. The flow runs against a real SQLite
 * database; only the project's processes are stand-ins: scripts/acaraje-catalog.ts runs the real
 * catalog queries, scripts/acaraje-views.ts is answered by the generated panel modules it would load
 * (lib/views/verify.ts, lib/triggers/target.ts) and the project's Prisma CLI by a function that runs
 * the SQL file it is given.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { Prompts } from "../src/commands/triggers";
import { runViews } from "../src/commands/views";
import { CATALOG_QUERIES, QueryResults, normalizeCatalog } from "../src/metadata/catalog";
import { writeCatalogScriptFile } from "../src/metadata/inspect";
import { readMetadataSet } from "../src/metadata/metadata-files";
import { NodeRunner } from "../src/shared/project-script";
import { generateTriggers } from "../src/steps/generate-triggers";
import { generateViews } from "../src/steps/generate-views";
import { UpdateConfig } from "../src/update/config";
import { CommandRunner } from "../src/update/migration";
import { readViewProposal, viewMigrationSql } from "../src/views/proposal-file";
import { CATALOG_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-catalog";
import { VIEWS_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-views";
import { loadGeneratedModule } from "./helpers/generated-module";
import { installFakePrismaCli } from "./helpers/generated-project";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite");

// The command's own prompts are replaced by the ones each test passes in.
jest.mock("@clack/prompts", () => ({}));

jest.setTimeout(60000);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const DDL = `
CREATE TABLE User (id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE VIEW base AS SELECT id, email FROM User;
CREATE VIEW reader AS SELECT email FROM base;
CREATE VIEW lonely AS SELECT id FROM User WHERE active = 1;
`;
const DATABASE_URL = "file:./dev.db";
const NOW = new Date("2026-12-12T12:34:56Z");

type Project = { dir: string; db: any; config: UpdateConfig; calls: string[]; run: NodeRunner; runCommand: CommandRunner; databaseUrl: string };

/** The catalog the generated scripts/acaraje-catalog.ts would read, from the same SELECTs. */
function catalogOf(db: any): SchemaMetadata.Catalog {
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

function project({ orm = "pure-sql", prismaMigrations = false }: { orm?: "prisma" | "pure-sql"; prismaMigrations?: boolean } = {}): Project {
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
  db.exec(DDL);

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
  };
  const answer = (marker: string, result: unknown) => ({ exitCode: 0, stdout: `noise\n${marker}${JSON.stringify(result)}\n`, stderr: "" });
  p.run = (args, { input }) => {
    const script = path.basename(args[1]);
    const command = args[2];
    p.calls.push(`${script} ${command}`);
    const payload = input ? JSON.parse(input) : {};
    if (script === "acaraje-catalog.ts" && command === "inspect") {
      const results: QueryResults = {};
      for (const [name, query] of Object.entries(CATALOG_QUERIES.sqlite)) {
        try {
          results[name] = { rows: db.prepare(query.sql[0]).all() };
        } catch (error) {
          results[name] = { error: (error as Error).message };
        }
      }
      return answer(CATALOG_SCRIPT_RESULT_MARKER, { ok: true, dialect: "sqlite", results });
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
function save(p: Project, input: Views.ProposalInput): string {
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

function prompts(answer = true) {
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

const viewNames = (p: Project) => p.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name`).all().map((row: any) => row.name);
const viewSql = (p: Project, name: string) => p.db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'view' AND name = ?`).get(name)?.sql;

function go(p: Project, action: "prepare" | "apply", id: string, ui = prompts(), options = {}) {
  return runViews(action, id, options, { config: p.config, prompts: ui.value, runners: { baseDir: p.dir, run: p.run, runCommand: p.runCommand, now: () => NOW } });
}

const CREATE = "CREATE VIEW active_users AS SELECT id, email FROM User WHERE active = 1";

describe("acaraje views prepare", () => {
  test("--prepare-only writes the reviewed statements as a migration and leaves the database alone", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    const ui = prompts();

    const outcome = await go(p, "prepare", id, ui, { prepareOnly: true });

    expect(outcome).toEqual({ ok: true, message: `Prepared. Nothing was applied to the database. Apply it with \`npx acaraje views apply ${id}\`.` });
    expect(ui.asked).toEqual([]);
    const file = path.join(p.dir, "database", "view-migrations", `20261212123456_acaraje_views_${id}.sql`);
    expect(fs.readFileSync(file, "utf-8")).toBe(viewMigrationSql((readViewProposal(id, p.dir) as { proposal: Views.Proposal }).proposal));
    expect(fs.readFileSync(file, "utf-8")).toContain('CREATE VIEW "active_users" AS\nSELECT id, email FROM User WHERE active = 1;');
    expect(viewNames(p)).toEqual(["base", "lonely", "reader"]);
    expect(ui.log.join("\n")).toContain("Create view active_users");
  });

  test("declining the separate confirmation applies nothing", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    const ui = prompts(false);

    const outcome = await go(p, "prepare", id, ui);

    expect(ui.asked).toEqual(["Apply this change to sqlite · dev.db now?"]);
    expect(outcome).toEqual({ ok: true, message: `Not applied: the database wasn't changed. Apply it later with \`npx acaraje views apply ${id}\`.` });
    expect(viewNames(p)).toEqual(["base", "lonely", "reader"]);
    expect(p.calls).not.toContain("acaraje-views.ts apply");
  });

  test("an unknown or malformed id is refused before anything runs", async () => {
    const p = project();
    expect(await go(p, "prepare", "nope")).toEqual({ ok: false, message: '"nope" isn\'t a proposal id: the panel gives 16 hexadecimal digits.' });
    expect((await go(p, "prepare", "0123456789abcdef")).message).toContain("There is no saved view proposal 0123456789abcdef");
    expect(p.calls).toEqual([]);
  });
});

describe("acaraje views apply", () => {
  test("needs a prepared migration", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    expect(await go(p, "apply", id)).toEqual({ ok: false, message: `Proposal ${id} hasn't been prepared yet. Run \`npx acaraje views prepare ${id}\` first.` });
  });

  test("creates the view after confirmation, records the views for the panel and confirms the outcome", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    await go(p, "prepare", id, prompts(), { prepareOnly: true });
    p.calls.length = 0;
    const ui = prompts();

    const outcome = await go(p, "apply", id, ui);

    expect(outcome).toEqual({ ok: true, message: "The panel shows the installed views as they are now." });
    expect(viewNames(p)).toEqual(["active_users", "base", "lonely", "reader"]);
    expect(ui.log).toContain("Applied and verified:\n  - active_users is installed.");
    // Checked when the command starts and again right before applying.
    expect(p.calls.filter((call) => call === "acaraje-views.ts check")).toHaveLength(2);
    const views = readMetadataSet(p.dir).views;
    expect(views).toMatchObject({ status: "verified", verifiedAt: NOW.toISOString(), dialect: "sqlite" });
    expect(views?.status === "verified" && views.views?.map((view) => view.name)).toEqual(["active_users", "base", "lonely", "reader"]);
  });

  test("an edit keeps the views that read it working: drop and create in one transaction", async () => {
    const p = project();
    const base = catalogOf(p.db).views!.find((view) => view.name === "base")!;
    const id = save(p, { operation: "edit", id: base.id, sql: "CREATE VIEW base AS SELECT id, email, name FROM User" });

    expect(await go(p, "prepare", id)).toMatchObject({ ok: true });

    expect(viewSql(p, "base")).toBe('CREATE VIEW "base" AS\nSELECT id, email, name FROM User');
    expect(p.db.prepare("SELECT * FROM reader").all()).toEqual([]);
  });

  test("a Prisma project gets a Prisma migration, run with prisma db execute and recorded as applied", async () => {
    const p = project({ orm: "prisma", prismaMigrations: true });
    const lonely = catalogOf(p.db).views!.find((view) => view.name === "lonely")!;
    const id = save(p, { operation: "drop", id: lonely.id });

    expect(await go(p, "prepare", id)).toEqual({ ok: true, message: "The panel shows the installed views as they are now." });

    expect(fs.existsSync(path.join(p.dir, "prisma", "migrations", `20261212123456_acaraje_views_${id}`, "migration.sql"))).toBe(true);
    expect(viewNames(p)).toEqual(["base", "reader"]);
    expect(p.calls).toEqual(expect.arrayContaining(["prisma db execute", "prisma migrate resolve"]));
    expect(p.calls).not.toContain("acaraje-views.ts apply");
  });
});

describe("a saved proposal is refused when it no longer applies", () => {
  test("for another database than DATABASE_URL points to", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    p.databaseUrl = "file:./other.db";

    const outcome = await go(p, "prepare", id);

    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("The proposal was reviewed for dev.db, but DATABASE_URL points to other.db.");
    expect(fs.existsSync(path.join(p.dir, "database", "view-migrations"))).toBe(false);
  });

  test("when the view changed since the review", async () => {
    const p = project();
    const lonely = catalogOf(p.db).views!.find((view) => view.name === "lonely")!;
    const id = save(p, { operation: "edit", id: lonely.id, sql: "CREATE VIEW lonely AS SELECT id, email FROM User" });
    p.db.exec("DROP VIEW lonely; CREATE VIEW lonely AS SELECT id FROM User");

    const outcome = await go(p, "prepare", id);

    expect(outcome).toEqual({ ok: false, message: "This change can't be prepared:\n  - lonely changed since the proposal was reviewed.\nReview the change again in the panel and save a new proposal." });
  });

  test("when a view or table now holds the name it creates", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    p.db.exec("CREATE TABLE active_users (id INTEGER)");

    expect((await go(p, "prepare", id)).message).toContain("A table named active_users now exists");
  });

  test("when a view now reads the one it drops, and when the database changed while the question was open", async () => {
    const p = project();
    const lonely = catalogOf(p.db).views!.find((view) => view.name === "lonely")!;
    const id = save(p, { operation: "drop", id: lonely.id });
    await go(p, "prepare", id, prompts(), { prepareOnly: true });
    p.db.exec("CREATE VIEW newcomer AS SELECT id FROM lonely");

    expect((await go(p, "apply", id)).message).toContain("lonely is now read by newcomer, so it can't be dropped (nothing cascades).");

    p.db.exec("DROP VIEW newcomer");
    const ui = prompts();
    ui.value.ask = async () => {
      p.db.exec("CREATE VIEW latecomer AS SELECT id FROM lonely");
      return true;
    };
    const outcome = await go(p, "apply", id, ui);
    expect(outcome.message).toContain("The database changed before the change was applied, so nothing was run");
    expect(viewNames(p)).toContain("lonely");
  });

  test("when the proposal file or its prepared migration was edited", async () => {
    const p = project();
    const id = save(p, { operation: "create", sql: CREATE });
    await go(p, "prepare", id, prompts(), { prepareOnly: true });
    const migration = path.join(p.dir, "database", "view-migrations", `20261212123456_acaraje_views_${id}.sql`);
    fs.appendFileSync(migration, "DROP TABLE User;\n");

    const ui = prompts();
    const outcome = await go(p, "apply", id, ui);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("The change wasn't applied");
    expect(ui.log).toContain("WARN Applying failed: The prepared migration differs from the reviewed proposal. Review and prepare it again.");
    expect(viewNames(p)).toEqual(["base", "lonely", "reader"]);
    expect(p.db.prepare("SELECT name FROM sqlite_master WHERE name = 'User'").get()).toBeTruthy();

    const file = path.join(p.dir, ".acaraje", "view-proposals", `${id}.json`);
    const proposal = JSON.parse(fs.readFileSync(file, "utf-8"));
    proposal.statements = ["DROP TABLE User"];
    fs.writeFileSync(file, JSON.stringify(proposal));
    expect((await go(p, "prepare", id)).message).toContain("The proposal file doesn't match its id: it was changed after it was saved.");
  });
});
