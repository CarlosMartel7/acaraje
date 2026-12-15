/**
 * `acaraje views sync`: after view SQL changed outside the panel, the installed views are read again
 * (scripts/acaraje-catalog.ts's real SQLite queries, against a real database) and recorded in
 * lib/parsed-views.ts, which every Database Views page reads at runtime: nothing is regenerated, the
 * removed-page choices in acaraje.views.json are kept, and a failed read keeps the last verified
 * views. The report names the views added, changed and removed (a rename is both).
 */
import fs from "fs";
import os from "os";
import path from "path";

import { Prompts } from "../src/commands/triggers";
import { runViewsSync } from "../src/commands/views";
import { CATALOG_QUERIES, QueryResults } from "../src/metadata/catalog";
import { writeCatalogScriptFile } from "../src/metadata/inspect";
import { PARSED_VIEWS_FILE, readMetadataSet } from "../src/metadata/metadata-files";
import { NodeRunner } from "../src/shared/project-script";
import { CATALOG_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-catalog";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite");

jest.mock("@clack/prompts", () => ({}));

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const DDL = `
CREATE TABLE User (id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT);
CREATE VIEW directory AS SELECT id, email FROM User;
CREATE VIEW names AS SELECT name FROM User;
CREATE VIEW doomed AS SELECT id FROM User;
`;
const EXPOSURE = `{\n  "removed": ["/doomed"]\n}\n`;

type Project = { dir: string; db: any; run: NodeRunner; failing: string | null; viewsQueryFails: boolean };

function project(): Project {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-view-sync-"));
  tmpDirs.push(dir);
  writeCatalogScriptFile("sqlite", "pure-sql", dir);
  fs.mkdirSync(path.join(dir, "node_modules", "tsx", "dist"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "package.json"), JSON.stringify({ bin: { tsx: "./dist/cli.mjs" } }));
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), "");
  fs.writeFileSync(path.join(dir, "acaraje.views.json"), EXPOSURE);
  const db = new DatabaseSync(path.join(dir, "dev.db"));
  db.exec(DDL);
  const p: Project = { dir, db, failing: null, viewsQueryFails: false, run: () => ({ exitCode: 1, stdout: "", stderr: "" }) };
  p.run = (args) => {
    if (path.basename(args[1]) !== "acaraje-catalog.ts" || args[2] !== "inspect") throw new Error(`unexpected ${args.join(" ")}`);
    if (p.failing) return { exitCode: 1, stdout: "", stderr: p.failing };
    const results: QueryResults = {};
    for (const [name, query] of Object.entries(CATALOG_QUERIES.sqlite)) {
      try {
        if (p.viewsQueryFails && name.toLowerCase().includes("view")) throw new Error("permission denied for the views");
        results[name] = { rows: db.prepare(query.sql[0]).all() };
      } catch (error) {
        results[name] = { error: (error as Error).message };
      }
    }
    return { exitCode: 0, stdout: `${CATALOG_SCRIPT_RESULT_MARKER}${JSON.stringify({ ok: true, dialect: "sqlite", results })}\n`, stderr: "" };
  };
  return p;
}

function prompts() {
  const log: string[] = [];
  const value: Prompts = {
    ask: async () => false,
    note: (message, title) => log.push(`${title}\n${message}`),
    info: (message) => log.push(message),
    warn: (message) => log.push(`WARN ${message}`),
    success: (message) => log.push(message),
  };
  return { value, log };
}

const sync = (p: Project, ui = prompts(), at = "2026-12-12T10:00:00Z") =>
  runViewsSync("sqlite", { prompts: ui.value, runners: { baseDir: p.dir, run: p.run, now: () => new Date(at) } });

const recordedNames = (p: Project) => {
  const views = readMetadataSet(p.dir).views;
  return views?.status === "verified" ? views.views?.map((view) => view.name) : views;
};

test("the first sync records the installed views", () => {
  const p = project();
  const ui = prompts();
  expect(sync(p, ui)).toEqual({ ok: true, message: "The panel shows the 3 installed views as they are now. Pages removed from the panel stay removed." });
  expect(ui.log).toEqual(["No verified views were recorded before: the panel now shows the 3 installed views."]);
  expect(recordedNames(p)).toEqual(["directory", "doomed", "names"]);
  expect(readMetadataSet(p.dir).views).toMatchObject({ status: "verified", verifiedAt: "2026-12-12T10:00:00.000Z" });
});

test("reports new, changed, dropped and renamed views, keeping the removed pages", () => {
  const p = project();
  sync(p);
  p.db.exec(`
    CREATE VIEW fresh AS SELECT email FROM User;
    DROP VIEW directory; CREATE VIEW directory AS SELECT id, email, name FROM User;
    DROP VIEW doomed;
    ALTER TABLE User RENAME TO Person;
  `);
  // A rename is a drop and a create under another name.
  p.db.exec("DROP VIEW names; CREATE VIEW people AS SELECT name FROM Person;");
  const ui = prompts();

  expect(sync(p, ui, "2026-12-12T11:00:00Z").ok).toBe(true);

  expect(ui.log).toEqual(["Since 2026-12-12T10:00:00.000Z\nAdded:\n  - fresh\n  - people\nChanged:\n  - directory\nRemoved:\n  - doomed\n  - names"]);
  expect(recordedNames(p)).toEqual(["directory", "fresh", "people"]);
  expect(fs.readFileSync(path.join(p.dir, "acaraje.views.json"), "utf-8")).toBe(EXPOSURE);
});

test("says so when nothing changed", () => {
  const p = project();
  sync(p);
  const ui = prompts();
  sync(p, ui, "2026-12-12T11:00:00Z");
  expect(ui.log).toEqual(["No view changed since 2026-12-12T10:00:00.000Z."]);
});

test("a failed read keeps the last verified views", () => {
  const p = project();
  sync(p);
  const before = fs.readFileSync(path.join(p.dir, PARSED_VIEWS_FILE), "utf-8");
  p.db.exec("DROP VIEW names");
  p.failing = "connect ECONNREFUSED";

  const outcome = sync(p, prompts(), "2026-12-12T11:00:00Z");

  expect(outcome.ok).toBe(false);
  expect(outcome.message).toContain("The panel keeps showing the views as verified at 2026-12-12T10:00:00.000Z.");
  expect(fs.readFileSync(path.join(p.dir, PARSED_VIEWS_FILE), "utf-8")).toBe(before);
});

test("a read that can't list the views keeps them too, and without a previous read says they stay unavailable", () => {
  const p = project();
  p.viewsQueryFails = true;
  const outcome = sync(p);
  expect(outcome.ok).toBe(false);
  expect(outcome.message).toContain("The views couldn't be read");
  expect(outcome.message).toContain("The panel shows the views as unavailable until they can be read.");
  expect(fs.existsSync(path.join(p.dir, PARSED_VIEWS_FILE))).toBe(false);
});
