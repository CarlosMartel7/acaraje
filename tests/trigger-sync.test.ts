/**
 * `acaraje triggers sync`: after trigger SQL changed outside the panel, the catalog is read again,
 * recorded in lib/parsed-triggers.ts and compared with the last verified state. Runs against a real
 * SQLite database; only the project's scripts/acaraje-triggers.ts is a stand-in, answering
 * `inspect` with the catalog query it would run.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { auditLogSql } from "../src/shared/audit-log";
import { generateTriggers } from "../src/steps/generate-triggers";
import { CATALOG_QUERIES, normalizeCatalog } from "../src/triggers/catalog";
import { readParsedTriggers, writeParsedTriggersFile } from "../src/triggers/parsed-triggers";
import { catalogChanges } from "../src/triggers/sync";
import { Prompts, runSync } from "../src/commands/triggers";
import { NodeRunner } from "../src/shared/project-script";
import { TRIGGERS_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-triggers";
import { loadGeneratedModule } from "./helpers/generated-module";
import { writeAuditPanelLib } from "./helpers/audit-triggers";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite");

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
const DETAILED = { operations: ["INSERT", "UPDATE", "DELETE"], fields: ["id", "name", "status"], mode: "Detailed", summaryKeys: false };
const PRODUCT = { table: "Product", columns: ["id", "name", "status"].map((name) => ({ name, kind: "value" })), primaryKey: ["id"] };

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-trigger-sync-"));
  tmpDirs.push(dir);
  generateTriggers("Acaraje", "sqlite", "pure-sql", dir);
  writeAuditPanelLib(dir, "sqlite", SCHEMA_SQL);
  fs.mkdirSync(path.join(dir, "node_modules", "tsx", "dist"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "package.json"), JSON.stringify({ bin: { tsx: "./dist/cli.mjs" } }));
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), "");
  const db = new DatabaseSync(path.join(dir, "dev.db"));
  db.exec(auditLogSql("sqlite"));
  db.exec(SCHEMA_SQL);
  const state = { reachable: true, commands: [] as string[] };
  const run: NodeRunner = (args) => {
    state.commands.push(args[2]);
    if (!state.reachable) return { exitCode: 1, stdout: "", stderr: "SQLITE_CANTOPEN: unable to open database file" };
    const rows = db.prepare(CATALOG_QUERIES.sqlite).all();
    return { exitCode: 0, stdout: `${TRIGGERS_SCRIPT_RESULT_MARKER}${JSON.stringify({ ok: true, dialect: "sqlite", rows })}\n`, stderr: "" };
  };
  let clock = 0;
  const sync = (ui = prompts()) => runSync("sqlite", { prompts: ui.value, runners: { baseDir: dir, run, now: () => new Date(Date.UTC(2026, 11, 11, 10, clock++)) } });
  const schemaObjects = () => db.prepare(`SELECT type, name, sql FROM sqlite_master ORDER BY type, name`).all();
  return { dir, db, state, sync, schemaObjects };
}

function prompts() {
  const log: string[] = [];
  const value: Prompts = {
    ask: async () => {
      throw new Error("sync never asks");
    },
    note: (message, title) => log.push(`${title}\n${message}`),
    info: (message) => log.push(message),
    warn: (message) => log.push(message),
    success: (message) => log.push(message),
  };
  return { value, log };
}

const sqlModule = (dir: string) => loadGeneratedModule(dir, "lib/audit/triggers.ts");
const audit = (dir: string) => loadGeneratedModule(dir, "lib/triggers/audit.ts");
const productCapture = (dir: string) => {
  const state = readParsedTriggers(dir)!;
  return audit(dir).auditTableOptions(state).find((option: Triggers.AuditTableOption) => option.table === "Product").installed;
};

describe("acaraje triggers sync", () => {
  test("reports what changed since the last verified read, and reads without writing to the database", () => {
    const { db, sync, schemaObjects, dir } = project();
    db.exec(`CREATE TRIGGER touch AFTER UPDATE ON Product BEGIN SELECT 1; END`);
    db.exec(`CREATE TRIGGER gone AFTER DELETE ON Product BEGIN SELECT 1; END`);
    const first = prompts();
    expect(sync(first)).toEqual({ ok: true, message: "The panel shows the 2 installed triggers as they are now." });
    expect(first.log).toEqual(["No verified trigger state was recorded before: the panel now shows the 2 installed triggers."]);

    // Changes made outside the panel.
    db.exec(`DROP TRIGGER touch; CREATE TRIGGER touch AFTER UPDATE ON Product BEGIN SELECT 2; END`);
    db.exec(`DROP TRIGGER gone`);
    db.exec(`CREATE TRIGGER fresh AFTER INSERT ON Product BEGIN SELECT 1; END`);
    const objects = schemaObjects();
    const second = prompts();
    expect(sync(second).ok).toBe(true);
    expect(second.log).toEqual(["Since 2026-12-11T10:00:00.000Z\nAdded:\n  - fresh on Product\nChanged:\n  - touch on Product\nRemoved:\n  - gone on Product"]);
    expect(schemaObjects()).toEqual(objects);

    const parsed = readParsedTriggers(dir) as Extract<Triggers.ParsedTriggers, { status: "verified" }>;
    expect(parsed.inspectedAt).toBe("2026-12-11T10:01:00.000Z");
    expect(parsed.catalog.triggers.map((trigger) => [trigger.name, trigger.definition])).toEqual([
      ["fresh", "CREATE TRIGGER fresh AFTER INSERT ON Product BEGIN SELECT 1; END"],
      ["touch", "CREATE TRIGGER touch AFTER UPDATE ON Product BEGIN SELECT 2; END"],
    ]);

    const third = prompts();
    sync(third);
    expect(third.log).toEqual(["No trigger changed since 2026-12-11T10:01:00.000Z."]);
  });

  test("custom SQL is recorded exactly as installed and never rewritten", () => {
    const { db, sync, dir } = project();
    const custom = `CREATE TRIGGER   "Weird Name"  AFTER INSERT ON Product
WHEN NEW.status IS NOT NULL
BEGIN
  -- the developer's own comment
  UPDATE Product SET name = upper(NEW.name) WHERE id = NEW.id;
END`;
    db.exec(custom);
    sync();
    sync();
    // As SQLite stores it (it tidies the space after CREATE TRIGGER itself).
    const [stored] = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'trigger'`).all().map((row: any) => row.sql);
    expect(stored).toContain("-- the developer's own comment");
    const [trigger] = (readParsedTriggers(dir) as any).catalog.triggers;
    expect(trigger).toMatchObject({ name: "Weird Name", definition: stored, ownership: { managed: false } });
  });

  test("a failed read keeps the last verified state and says so", () => {
    const { db, sync, dir, state } = project();
    db.exec(`CREATE TRIGGER touch AFTER UPDATE ON Product BEGIN SELECT 1; END`);
    sync();
    const before = fs.readFileSync(path.join(dir, "lib", "parsed-triggers.ts"), "utf-8");
    state.reachable = false;
    const outcome = sync();
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("SQLITE_CANTOPEN");
    expect(outcome.message).toContain("The panel keeps showing the triggers as verified at 2026-12-11T10:00:00.000Z.");
    expect(fs.readFileSync(path.join(dir, "lib", "parsed-triggers.ts"), "utf-8")).toBe(before);
  });

  test("without a verified state, a failed read leaves the triggers unavailable, never empty", () => {
    const { sync, dir, state } = project();
    fs.rmSync(path.join(dir, "lib", "parsed-triggers.ts"), { force: true });
    state.reachable = false;
    expect(sync().message).toContain("The panel shows the triggers as unavailable until they can be read.");
    expect(readParsedTriggers(dir)).toEqual({ status: "unavailable", reason: expect.stringContaining("SQLITE_CANTOPEN") });
  });
});

describe("audit capture changed outside the panel", () => {
  test("capture SQL generated elsewhere (a migration of the project's own) is shown in the guided editor after sync", () => {
    const { db, sync, dir } = project();
    for (const statement of sqlModule(dir).auditTriggerSql("sqlite", PRODUCT, DETAILED).create) db.exec(statement);
    sync();
    expect(productCapture(dir)).toEqual({ status: "configured", capture: DETAILED, triggers: expect.any(Array), verified: true });

    // Regenerated with other settings, applied by hand.
    const summary = { operations: ["DELETE"], fields: ["id", "name"], mode: "Summary", summaryKeys: true };
    const sqlite = sqlModule(dir).auditTriggerSql("sqlite", PRODUCT, DETAILED);
    for (const statement of sqlite.drop) db.exec(statement);
    for (const statement of sqlModule(dir).auditTriggerSql("sqlite", PRODUCT, summary).create) db.exec(statement);
    const ui = prompts();
    sync(ui);
    expect(ui.log[0]).toContain("Removed:\n  - acaraje_audit_Product_insert on Product\n  - acaraje_audit_Product_update on Product");
    expect(ui.log[0]).toContain("Changed:\n  - acaraje_audit_Product_delete on Product");
    expect(productCapture(dir)).toEqual({ status: "configured", capture: summary, triggers: ["acaraje_audit_Product_delete"], verified: true });
  });

  test("a capture trigger edited by hand is kept as it is and no longer offered to the guided editor", () => {
    const { db, sync, dir } = project();
    for (const statement of sqlModule(dir).auditTriggerSql("sqlite", PRODUCT, DETAILED).create) db.exec(statement);
    sync();
    const [definition] = db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'acaraje_audit_Product_update'`).all().map((row: any) => row.sql);
    const edited = definition.replace("INSERT INTO", "-- skip drafts later\n  INSERT INTO");
    db.exec(`DROP TRIGGER acaraje_audit_Product_update`);
    db.exec(edited);
    sync();
    expect(productCapture(dir)).toMatchObject({ status: "unreadable", reason: expect.stringContaining("acaraje_audit_Product_update was changed after Acarajé generated it") });
    const recorded = (readParsedTriggers(dir) as any).catalog.triggers.find((trigger: Triggers.InstalledTrigger) => trigger.name === "acaraje_audit_Product_update");
    expect(recorded.definition).toBe(edited);
  });

  test("events captured before an edit stay readable", () => {
    const { db, sync, dir } = project();
    for (const statement of sqlModule(dir).auditTriggerSql("sqlite", PRODUCT, DETAILED).create) db.exec(statement);
    db.exec(`INSERT INTO Product (id, name, status) VALUES (1, 'Lamp', 'new')`);
    for (const statement of sqlModule(dir).auditTriggerSql("sqlite", PRODUCT, DETAILED).drop) db.exec(statement);
    for (const statement of sqlModule(dir).auditTriggerSql("sqlite", PRODUCT, { ...DETAILED, operations: ["UPDATE"] }).create) db.exec(statement);
    db.exec(`UPDATE Product SET name = 'Desk lamp' WHERE id = 1`);
    sync();
    expect(db.prepare(`SELECT operation FROM AuditLogs ORDER BY id`).all()).toEqual([{ operation: "INSERT" }, { operation: "UPDATE" }]);
    expect(productCapture(dir)).toMatchObject({ status: "configured", capture: { operations: ["UPDATE"] } });
  });
});

describe("catalogChanges", () => {
  const catalog = (triggers: Partial<Triggers.InstalledTrigger>[]): Triggers.Catalog =>
({
      dialect: "sqlite",
      capabilities: [],
      unidentified: 0,
      triggers: triggers.map((trigger) => ({
        id: `/T/${trigger.name}`,
        name: trigger.name!,
        schema: null,
        table: "T",
        timing: "AFTER",
        events: ["INSERT"],
        level: "ROW",
        enabled: null,
        definition: "x",
        function: null,
        ownership: { managed: false },
        missing: [],
        ...trigger,
      })) as Triggers.InstalledTrigger[],
    });

  test("compares by identity and reports triggers the catalog shows only in part", () => {
    const before = catalog([{ name: "a" }, { name: "b" }, { name: "c" }]);
    const after = catalog([{ name: "a" }, { name: "b", enabled: false }, { name: "d", definition: null, missing: ["definition"] as Triggers.MissingMetadata[] }]);
    expect(catalogChanges(before, after)).toEqual({ added: ["d on T"], changed: ["b on T"], removed: ["c on T"], incomplete: ["d on T"] });
    expect(catalogChanges(null, before)).toEqual({ added: ["a on T", "b on T", "c on T"], changed: [], removed: [], incomplete: [] });
  });
});
