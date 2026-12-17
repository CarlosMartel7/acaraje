/**
 * `acaraje triggers prepare` and `apply`: a proposal saved by the panel becomes a migration file,
 * and is applied only after a separate confirmation and a fresh check that the database still
 * holds what was reviewed. The flow runs against a real SQLite database; only the project's
 * processes are stand-ins: scripts/acaraje-triggers.ts is answered by the generated panel modules
 * it would load (lib/triggers/verify.ts, lib/triggers/target.ts) and the project's Prisma CLI by a
 * function that runs the SQL file it is given.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { AUDIT_LOG_COLUMNS, auditLogSql } from "../src/shared/audit-log";
import { generateTriggers } from "../src/steps/generate-triggers";
import { CATALOG_QUERIES, normalizeCatalog } from "../src/triggers/catalog";
import { readParsedTriggers, writeParsedTriggersFile } from "../src/triggers/parsed-triggers";
import { TRIGGERS_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-triggers";
import { Prompts, runTriggers } from "../src/commands/triggers";
import { applyProposal } from "../src/triggers/apply";
import { migrationSql, readProposal, writeMigration } from "../src/triggers/proposal-file";
import { UpdateConfig } from "../src/update/config";
import { NodeRunner } from "../src/shared/project-script";
import { CommandRunner } from "../src/update/migration";
import { loadGeneratedModule } from "./helpers/generated-module";
import { installFakePrismaCli } from "./helpers/generated-project";
import { auditDatabaseStub, writeAuditPanelLib } from "./helpers/audit-triggers";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite");

// The command's own prompts are replaced by the ones each test passes in.
jest.mock("@clack/prompts", () => ({}));

jest.setTimeout(60000);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const SCHEMA_SQL = `
CREATE TABLE Product (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT
);
`;
const DATABASE_URL = "file:./dev.db";
const DETAILED = { operations: ["INSERT", "UPDATE", "DELETE"], fields: ["id", "name", "status"], mode: "Detailed", summaryKeys: false };

type Project = {
  dir: string;
  db: any;
  config: UpdateConfig;
  /** Every project script command and Prisma CLI call, in order. */
  calls: string[];
  run: NodeRunner;
  runCommand: CommandRunner;
  /** Set to make the next `apply` fail after running this many statements, outside any transaction. */
  failApplyAfter: number | null;
  databaseUrl: string;
};

function project({ orm = "pure-sql", prismaMigrations = false }: { orm?: "prisma" | "pure-sql"; prismaMigrations?: boolean } = {}): Project {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-trigger-apply-"));
  tmpDirs.push(dir);
  generateTriggers("Acaraje", "sqlite", orm, dir);
  writeAuditPanelLib(dir, "sqlite", SCHEMA_SQL);
  fs.mkdirSync(path.join(dir, "node_modules", "tsx", "dist"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "package.json"), JSON.stringify({ bin: { tsx: "./dist/cli.mjs" } }));
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), "");
  if (orm === "prisma") installFakePrismaCli(dir);
  const schemaFile = path.join(dir, orm === "prisma" ? "prisma/schema.prisma" : "database/schema.sql");
  if (orm === "prisma") {
    fs.mkdirSync(path.dirname(schemaFile), { recursive: true });
    fs.writeFileSync(schemaFile, 'datasource db {\n  provider = "sqlite"\n  url = env("DATABASE_URL")\n}\n');
  }
  if (prismaMigrations) fs.mkdirSync(path.join(dir, "prisma", "migrations"), { recursive: true });

  const db = new DatabaseSync(path.join(dir, "dev.db"));
  db.exec(auditLogSql("sqlite"));
  db.exec(SCHEMA_SQL);

  const p: Project = {
    dir,
    db,
    config: { design: {} as any, panelName: "Acaraje", api: "rest", orm, schemaFile, protectedRoutes: [] },
    calls: [],
    failApplyAfter: null,
    databaseUrl: DATABASE_URL,
    run: () => {
      throw new Error("replaced below");
    },
    runCommand: () => {
      throw new Error("replaced below");
    },
  };

  const answer = (result: unknown) => ({ exitCode: 0, stdout: `noise\n${TRIGGERS_SCRIPT_RESULT_MARKER}${JSON.stringify(result)}\n`, stderr: "" });
  p.run = (args, { input }) => {
    const command = args[2];
    p.calls.push(command);
    const payload = input ? JSON.parse(input) : {};
    if (command === "inspect") return answer({ ok: true, dialect: "sqlite", rows: db.prepare(CATALOG_QUERIES.sqlite).all() });
    if (command === "check") {
      const { checkProposal } = loadGeneratedModule(dir, "lib/triggers/verify.ts");
      const target = loadGeneratedModule(dir, "lib/triggers/target.ts").describeTarget(p.databaseUrl, "sqlite", dir);
      return answer({ ok: true, target: target.target, check: checkProposal(payload.proposal, { catalog: payload.catalog, target: target.target }) });
    }
    if (command === "confirm") {
      const { confirmProposal } = loadGeneratedModule(dir, "lib/triggers/verify.ts");
      return answer({ ok: true, confirmation: confirmProposal(payload.proposal, payload.catalog) });
    }
    if (command === "apply") {
      const statements: string[] = payload.statements;
      if (p.failApplyAfter !== null) {
        statements.slice(0, p.failApplyAfter).forEach((statement) => db.exec(statement));
        return answer({ ok: false, error: "disk I/O error", executed: p.failApplyAfter });
      }
      if (payload.transactional) db.exec("BEGIN");
      try {
        for (const statement of statements) db.exec(statement);
        if (payload.transactional) db.exec("COMMIT");
        return answer({ ok: true, executed: statements.length });
      } catch (error) {
        if (payload.transactional) db.exec("ROLLBACK");
        return answer({ ok: false, error: (error as Error).message, executed: 0 });
      }
    }
    throw new Error(`unexpected script command ${command}`);
  };
  p.runCommand = (invocation) => {
    const args = invocation.args.slice(1);
    p.calls.push(`prisma ${args.slice(0, 2).join(" ")}`);
    if (args[0] === "db" && args[1] === "execute") {
      const file = args[args.indexOf("--file") + 1];
      try {
        db.exec(fs.readFileSync(file, "utf-8"));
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
  syncCatalog(p);
  return p;
}

/** lib/parsed-triggers.ts as the panel would have it: the database's current catalog. */
function syncCatalog(p: Project): void {
  const catalog = normalizeCatalog("sqlite", p.db.prepare(CATALOG_QUERIES.sqlite).all());
  writeParsedTriggersFile({ status: "verified", inspectedAt: "2026-12-11T10:00:00.000Z", catalog }, p.dir);
}

/** Reviews and saves a change in the panel, as "Save for the CLI" does; returns the proposal id. */
async function save(p: Project, input: Triggers.ProposalInput): Promise<string> {
  syncCatalog(p);
  const { prepareTriggerProposal } = loadGeneratedModule(p.dir, "lib/triggers/proposal-store.ts", { "@/lib/audit/database": auditDatabaseStub(AUDIT_LOG_COLUMNS) });
  const previous = { ACARAJE_DEV_TOOLS: process.env.ACARAJE_DEV_TOOLS, NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };
  Object.assign(process.env, { NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL });
  try {
    const outcome = await prepareTriggerProposal({ input, save: true }, { projectDir: p.dir });
    if (!outcome.ok) throw new Error(outcome.errors.join(" "));
    return outcome.review.proposal.id;
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function prompts(answer: boolean | (() => boolean) = true) {
  const log: string[] = [];
  const asked: string[] = [];
  const value: Prompts = {
    ask: async (message) => {
      asked.push(message);
      return typeof answer === "function" ? answer() : answer;
    },
    note: (message) => log.push(message),
    info: (message) => log.push(message),
    warn: (message) => log.push(`WARN ${message}`),
    success: (message) => log.push(message),
  };
  return { value, log, asked };
}

const triggerNames = (p: Project) => p.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name`).all().map((row: any) => row.name);

function go(p: Project, action: "prepare" | "apply", id: string, ui = prompts(), options = {}) {
  return runTriggers(action, id, options, { config: p.config, prompts: ui.value, runners: { baseDir: p.dir, run: p.run, runCommand: p.runCommand, now: () => new Date("2026-12-11T12:34:56Z") } });
}

const enableCapture = { operation: "audit", table: "Product", capture: DETAILED } as Triggers.ProposalInput;

describe("prepare and apply on SQLite (raw SQL panel)", () => {
  test("prepares the migration file, applies it once confirmed, and verifies the result in the catalog", async () => {
    const p = project();
    const id = await save(p, enableCapture);
    const ui = prompts(true);

    const outcome = await go(p, "prepare", id, ui);
    expect(outcome).toEqual({ ok: true, message: "The panel shows the installed triggers as they are now." });

    const file = `database/trigger-migrations/20261211123456_acaraje_triggers_${id}.sql`;
    const { proposal } = readProposal(id, p.dir) as { ok: true; proposal: Triggers.Proposal };
    expect(fs.readFileSync(path.join(p.dir, file), "utf-8")).toBe(migrationSql(proposal));
    expect(ui.asked).toEqual(["Apply this change to sqlite · dev.db now?"]);
    expect(p.calls).toEqual(["inspect", "check", "inspect", "check", "apply", "inspect", "confirm"]);

    expect(triggerNames(p)).toEqual(["acaraje_audit_Product_delete", "acaraje_audit_Product_insert", "acaraje_audit_Product_update"]);
    p.db.exec(`INSERT INTO Product (id, name) VALUES (1, 'Lamp')`);
    expect(p.db.prepare(`SELECT operation FROM AuditLogs`).all()).toEqual([{ operation: "INSERT" }]);

    const parsed = readParsedTriggers(p.dir);
    expect(parsed?.status).toBe("verified");
    expect((parsed as any).catalog.triggers.map((trigger: Triggers.InstalledTrigger) => trigger.ownership)).toEqual(Array(3).fill(expect.objectContaining({ managed: true, kind: "audit" })));
  });

  test("--prepare-only writes the migration file and never asks or touches the database", async () => {
    const p = project();
    const id = await save(p, enableCapture);
    const ui = prompts(true);
    const outcome = await go(p, "prepare", id, ui, { prepareOnly: true });
    expect(outcome.message).toContain(`npx acaraje triggers apply ${id}`);
    expect(ui.asked).toEqual([]);
    expect(p.calls).toEqual(["inspect", "check"]);
    expect(triggerNames(p)).toEqual([]);

    // Applying later goes through the same check and question.
    const later = prompts(true);
    expect((await go(p, "apply", id, later)).ok).toBe(true);
    expect(later.asked).toHaveLength(1);
    expect(triggerNames(p)).toHaveLength(3);
  });

  test("declining the confirmation keeps the prepared file and leaves the database as it was", async () => {
    const p = project();
    const id = await save(p, enableCapture);
    const outcome = await go(p, "prepare", id, prompts(false));
    expect(outcome).toEqual({ ok: true, message: `Not applied: the database wasn't changed. Apply it later with \`npx acaraje triggers apply ${id}\`.` });
    expect(p.calls).not.toContain("apply");
    expect(triggerNames(p)).toEqual([]);
    expect(fs.readdirSync(path.join(p.dir, "database", "trigger-migrations"))).toHaveLength(1);
  });

  test("apply needs a prepared proposal", async () => {
    const p = project();
    const id = await save(p, enableCapture);
    expect(await go(p, "apply", id)).toEqual({ ok: false, message: `Proposal ${id} hasn't been prepared yet. Run \`npx acaraje triggers prepare ${id}\` first.` });
    expect(p.calls).toEqual([]);
  });

  test("a stale proposal is refused before anything is written: review it again", async () => {
    const p = project();
    const id = await save(p, enableCapture);
    // Someone created a trigger with one of the names the proposal creates.
    p.db.exec(`CREATE TRIGGER "acaraje_audit_Product_insert" AFTER INSERT ON Product BEGIN SELECT 1; END`);
    const outcome = await go(p, "prepare", id);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("A trigger named acaraje_audit_Product_insert now exists");
    expect(outcome.message).toContain("Review the change again in the panel and save a new proposal.");
    expect(fs.existsSync(path.join(p.dir, "database", "trigger-migrations"))).toBe(false);
  });

  test("a changed definition stops an edit, and a removed trigger stops its removal", async () => {
    const p = project();
    p.db.exec(`CREATE TRIGGER touch AFTER UPDATE ON Product BEGIN SELECT 1; END`);
    const edit = await save(p, { operation: "edit", id: "/Product/touch", sql: "CREATE TRIGGER touch AFTER UPDATE ON Product BEGIN SELECT 2; END" });
    const remove = await save(p, { operation: "remove", id: "/Product/touch" });

    p.db.exec(`DROP TRIGGER touch; CREATE TRIGGER touch AFTER UPDATE ON Product BEGIN SELECT 3; END`);
    expect((await go(p, "prepare", edit)).message).toContain("touch on Product changed since the proposal was reviewed.");
    p.db.exec(`DROP TRIGGER touch`);
    expect((await go(p, "prepare", remove)).message).toContain("touch on Product is no longer installed.");
  });

  test("a proposal for another database, or edited after it was saved, is refused", async () => {
    const p = project();
    const id = await save(p, enableCapture);
    p.databaseUrl = "file:./other.db";
    expect((await go(p, "prepare", id)).message).toContain("The proposal was reviewed for dev.db, but DATABASE_URL points to other.db.");

    p.databaseUrl = DATABASE_URL;
    const file = path.join(p.dir, ".acaraje", "trigger-proposals", `${id}.json`);
    const tampered = JSON.parse(fs.readFileSync(file, "utf-8"));
    tampered.statements.push("DROP TABLE Product");
    fs.writeFileSync(file, JSON.stringify(tampered));
    expect((await go(p, "prepare", id)).message).toContain("The proposal file doesn't match its id");
  });

  test("a change made while the question was open stops the apply, and nothing runs", async () => {
    const p = project();
    const id = await save(p, enableCapture);
    const ui = prompts(() => {
      p.db.exec(`CREATE TRIGGER "acaraje_audit_Product_update" AFTER UPDATE ON Product BEGIN SELECT 1; END`);
      return true;
    });
    const outcome = await go(p, "prepare", id, ui);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("The database changed before the change was applied, so nothing was run");
    expect(p.calls).not.toContain("apply");
    expect(triggerNames(p)).toEqual(["acaraje_audit_Product_update"]);
  });

  test("a failed transaction is reported as not applied", async () => {
    const p = project();
    // A general trigger whose statement fails when run: its table doesn't exist.
    p.db.exec(`CREATE TABLE Gone (id INTEGER PRIMARY KEY)`);
    syncCatalog(p);
    const id = await save(p, { operation: "create", sql: "CREATE TRIGGER t AFTER INSERT ON Gone BEGIN SELECT 1; END" });
    p.db.exec(`DROP TABLE Gone`);
    const ui = prompts(true);
    const outcome = await go(p, "prepare", id, ui);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("The change wasn't applied");
    expect(ui.log.join("\n")).toContain("WARN Applying failed");
    expect(triggerNames(p)).toEqual([]);
  });

  test("a partly applied change is reported with what the catalog confirms, and the panel shows the actual state", async () => {
    const p = project();
    p.db.exec(`CREATE TRIGGER touch AFTER UPDATE ON Product BEGIN SELECT 1; END`);
    const id = await save(p, { operation: "edit", id: "/Product/touch", sql: "CREATE TRIGGER touch AFTER UPDATE ON Product BEGIN SELECT 2; END" });
    p.failApplyAfter = 1; // the DROP ran, the CREATE didn't
    const outcome = await go(p, "prepare", id);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("The change was only partly applied.");
    expect(outcome.message).toContain("touch on Product was dropped.");
    expect(outcome.message).toContain("touch on Product wasn't created again.");
    expect((readParsedTriggers(p.dir) as any).catalog.triggers).toEqual([]);
  });
});

describe("Prisma panels", () => {
  test("a Prisma migration is written, applied through prisma db execute in a transaction, and recorded as applied", async () => {
    const p = project({ orm: "prisma", prismaMigrations: true });
    const id = await save(p, enableCapture);
    const outcome = await go(p, "prepare", id);
    expect(outcome.ok).toBe(true);
    const name = `20261211123456_acaraje_triggers_${id}`;
    expect(fs.existsSync(path.join(p.dir, "prisma", "migrations", name, "migration.sql"))).toBe(true);
    expect(p.calls).toEqual(["inspect", "check", "inspect", "check", "prisma db execute", "inspect", "confirm", "prisma migrate resolve"]);
    expect(triggerNames(p)).toHaveLength(3);
  });

  test("without a migrations folder the file goes next to the schema and Prisma Migrate isn't involved", async () => {
    const p = project({ orm: "prisma" });
    const id = await save(p, enableCapture);
    expect((await go(p, "prepare", id)).ok).toBe(true);
    expect(fs.readdirSync(path.join(p.dir, "prisma", "trigger-migrations"))).toEqual([`20261211123456_acaraje_triggers_${id}.sql`]);
    expect(p.calls).not.toContain("prisma migrate resolve");
  });

  test("a separate Prisma migration target is refused without touching the database", async () => {
    const p = project({ orm: "prisma" });
    const id = await save(p, enableCapture);
    const source = fs.readFileSync(p.config.schemaFile, "utf-8");
    fs.writeFileSync(p.config.schemaFile, source.replace("}", '  directUrl = env("DIRECT_URL")\n}'));
    expect((await go(p, "prepare", id, prompts(), { prepareOnly: true })).ok).toBe(true);
    const ui = prompts(true);
    const result = await go(p, "apply", id, ui);
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("directUrl") });
    expect(ui.asked).toEqual([]);
    expect(p.calls).not.toContain("prisma db execute");
    expect(triggerNames(p)).toEqual([]);
  });

  test("the SQL handed to prisma db execute is wrapped in a transaction, except on MySQL", () => {
    const p = project({ orm: "prisma" });
    const scripts: string[] = [];
    const capture: CommandRunner = (invocation) => {
      scripts.push(fs.readFileSync(invocation.args[invocation.args.indexOf("--file") + 1], "utf-8"));
      return { exitCode: 0, output: "" };
    };
    const proposal = (dialect: Triggers.Dialect) => ({ id: "0123456789abcdef", kind: "general", project: "acaraje", target: { dialect, database: "db" }, operation: "remove", trigger: { schema: null, table: "T", name: "t" }, statements: ["DROP TRIGGER t"], notes: [] }) as unknown as Triggers.Proposal;
    for (const dialect of ["sqlite", "mysql"] as const) {
      const prepared = writeMigration(p.config, proposal(dialect), { baseDir: p.dir });
      expect(applyProposal(p.config, proposal(dialect), prepared, { baseDir: p.dir, runCommand: capture })).toEqual({ ok: true });
      fs.rmSync(path.join(p.dir, prepared.file));
    }
    expect(scripts[0]).toMatch(/^BEGIN;\n[\s\S]*DROP TRIGGER t;\n\nCOMMIT;\n$/);
    expect(scripts[1]).not.toContain("BEGIN;");
    expect(scripts[1]).toContain("set a DELIMITER around each CREATE TRIGGER");
  });
});

test.each(["prisma", "pure-sql"] as const)("a changed migration is refused before the %s write", async (orm) => {
  const p = project({ orm });
  const id = await save(p, enableCapture);
  expect((await go(p, "prepare", id, prompts(), { prepareOnly: true })).ok).toBe(true);
  const { proposal } = readProposal(id, p.dir) as { ok: true; proposal: Triggers.Proposal };
  const { file } = writeMigration(p.config, proposal, { baseDir: p.dir });
  fs.appendFileSync(path.join(p.dir, file), "\n-- A local edit made after review.\n");
  p.calls.length = 0;
  const outcome = await go(p, "apply", id, prompts(true));
  expect(outcome.ok).toBe(false);
  expect(p.calls).not.toContain("apply");
  expect(p.calls).not.toContain("prisma db execute");
  expect(triggerNames(p)).toEqual([]);
});

describe("proposal files", () => {
  test("reads only well-formed proposals by their id", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-proposal-file-"));
    tmpDirs.push(dir);
    expect(readProposal("../../etc/passwd", dir)).toEqual({ ok: false, error: expect.stringContaining("isn't a proposal id") });
    expect(readProposal("0123456789abcdef", dir)).toEqual({ ok: false, error: expect.stringContaining("There is no saved proposal 0123456789abcdef") });
    const folder = path.join(dir, ".acaraje", "trigger-proposals");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "0123456789abcdef.json"), "{");
    expect(readProposal("0123456789abcdef", dir)).toEqual({ ok: false, error: expect.stringContaining("isn't valid JSON") });
    fs.writeFileSync(path.join(folder, "0123456789abcdef.json"), JSON.stringify({ format: 1, id: "0123456789abcdef" }));
    expect(readProposal("0123456789abcdef", dir)).toEqual({ ok: false, error: expect.stringContaining("isn't a trigger proposal") });
  });

  test("preparing again reuses the migration already written for the proposal", async () => {
    const p = project();
    const id = await save(p, enableCapture);
    const { proposal } = readProposal(id, p.dir) as { ok: true; proposal: Triggers.Proposal };
    const first = writeMigration(p.config, proposal, { baseDir: p.dir, now: new Date("2026-12-11T00:00:00Z") });
    const second = writeMigration(p.config, proposal, { baseDir: p.dir, now: new Date("2026-12-12T00:00:00Z") });
    expect(first.created).toBe(true);
    expect(second).toEqual({ ...first, created: false });
  });
});

describe("PostgreSQL functions a change depends on", () => {
  const TOUCH_FN = "CREATE OR REPLACE FUNCTION public.touch()\n RETURNS trigger\n LANGUAGE plpgsql\nAS $function$ BEGIN NEW.at := now(); RETURN NEW; END; $function$";
  const trigger = (name: string, fn: string, overrides: Partial<Triggers.InstalledTrigger> = {}): Triggers.InstalledTrigger => ({
    id: `public/User/${name}`,
    name,
    schema: "public",
    table: "User",
    timing: "BEFORE",
    events: ["UPDATE"],
    level: "ROW",
    enabled: true,
    definition: `CREATE TRIGGER ${name} BEFORE UPDATE ON public."User" FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
    function: { schema: "public", name: fn, definition: fn === "touch" ? TOUCH_FN : `CREATE FUNCTION public.${fn}() ...` },
    ownership: { managed: false },
    missing: [],
    ...overrides,
  });
  const catalog = (triggers: Triggers.InstalledTrigger[]): Triggers.Catalog => ({ dialect: "postgresql", triggers, capabilities: [], unidentified: 0 });
  const target = { dialect: "postgresql" as const, database: "localhost:5432/app" };

  function modules(triggers: Triggers.InstalledTrigger[]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-trigger-verify-"));
    tmpDirs.push(dir);
    generateTriggers("Acaraje", "postgresql", "pure-sql", dir);
    writeAuditPanelLib(dir, "postgresql", SCHEMA_SQL);
    const state = { status: "verified" as const, inspectedAt: "2026-12-11T10:00:00.000Z", catalog: catalog(triggers) };
    writeParsedTriggersFile(state, dir);
    const { buildProposal, proposalContent } = loadGeneratedModule(dir, "lib/triggers/proposal.ts");
    const { checkProposal } = loadGeneratedModule(dir, "lib/triggers/verify.ts");
    const propose = (input: Triggers.ProposalInput): Triggers.Proposal => {
      const { proposal } = buildProposal(input, { state, target, project: "acaraje" });
      proposal.id = require("crypto").createHash("sha256").update(proposalContent(proposal)).digest("hex").slice(0, 16);
      return proposal;
    };
    return { propose, checkProposal };
  }

  test("a function the change drops must still be unused", () => {
    const installed = [trigger("solo", "solo_fn")];
    const { propose, checkProposal } = modules(installed);
    const proposal = propose({ operation: "remove", id: "public/User/solo", dropFunction: true });
    expect(checkProposal(proposal, { catalog: catalog(installed), target })).toEqual({ ok: true });
    const borrowed = catalog([...installed, trigger("borrower", "solo_fn")]);
    expect(checkProposal(proposal, { catalog: borrowed, target })).toEqual({ ok: false, problems: ["The function solo_fn would be dropped, but borrower on User now run it."] });
  });

  test("a function the change replaces must still be run by the triggers the review named", () => {
    const installed = [trigger("touch_user", "touch"), trigger("touch_user_again", "touch")];
    const { propose, checkProposal } = modules(installed);
    const proposal = propose({
      operation: "edit",
      id: "public/User/touch_user",
      sql: 'CREATE TRIGGER touch_user BEFORE UPDATE ON public."User" FOR EACH ROW EXECUTE FUNCTION touch()',
      functionSql: TOUCH_FN.replace("now()", "clock_timestamp()"),
    });
    expect(checkProposal(proposal, { catalog: catalog(installed), target })).toEqual({ ok: true });
    expect(checkProposal(proposal, { catalog: catalog([installed[0]]), target })).toEqual({ ok: false, problems: ["The triggers that run touch changed since the review (now: none)."] });
  });
});
