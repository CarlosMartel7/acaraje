/**
 * Editing a view must keep what is attached to it besides its definition (PR #38 audit, finding 2).
 * The edit dropped and recreated the view on SQLite and on PostgreSQL (when no other view read it),
 * which silently dropped the triggers on it and, on PostgreSQL, the privileges granted on it; and
 * MySQL's CREATE OR REPLACE VIEW, written without the view's DEFINER, SQL SECURITY, ALGORITHM and
 * CHECK OPTION, reset them to their defaults, which can change who the view runs as.
 *
 * Now an edit restates the settings the database resets, recreates SQLite triggers from their stored
 * statements, replaces PostgreSQL views in place whenever their existing columns stay first, and
 * refuses an edit that would lose something it can't restate.
 */
import { loadGeneratedModule } from "../helpers/generated-module";
import { cleanupViewProjects, go, project, prompts, save } from "../helpers/view-project";
import fs from "fs";
import os from "os";
import path from "path";
import { generateTriggers } from "../../src/steps/generate-triggers";
import { generateViews } from "../../src/steps/generate-views";

jest.mock("@clack/prompts", () => ({}));
jest.setTimeout(60000);

const dirs: string[] = [];
afterAll(() => {
  cleanupViewProjects();
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("SQLite, against a real database", () => {
  const DDL = `
CREATE TABLE User (id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT);
CREATE VIEW people AS SELECT id, email FROM User;
CREATE TRIGGER people_insert INSTEAD OF INSERT ON people BEGIN INSERT INTO User (id, email) VALUES (NEW.id, NEW.email); END;
`;
  const triggers = (db: any) => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all();

  test("an edit keeps the triggers on the view", async () => {
    const p = project({ ddl: DDL });
    const before = triggers(p.db);
    const id = save(p, { operation: "edit", id: "/people", sql: "CREATE VIEW people AS SELECT id, email, name FROM User" });

    const outcome = await go(p, "prepare", id, prompts(true));
    expect(outcome).toMatchObject({ ok: true });

    expect(triggers(p.db)).toEqual(before);
    p.db.exec("INSERT INTO people (id, email) VALUES (7, 'g@example.com')");
    expect(p.db.prepare("SELECT email FROM User WHERE id = 7").get()).toEqual({ email: "g@example.com" });
  });

  test("an edit that removes columns its triggers may read is refused", () => {
    const p = project({ ddl: DDL });
    expect(() => save(p, { operation: "edit", id: "/people", sql: "CREATE VIEW people AS SELECT id FROM User" })).toThrow(/people_insert/);
    expect(triggers(p.db)).toHaveLength(1);
  });
});

/** The proposal lib of a project on `dialect`. */
function proposalLib(dialect: SchemaMetadata.Dialect) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-view-settings-"));
  dirs.push(dir);
  generateTriggers("Acaraje", dialect, "pure-sql", dir);
  generateViews("Acaraje", "rest", "pure-sql", dir);
  return loadGeneratedModule(dir, "lib/views/proposal.ts");
}

const NO_SETTINGS = { options: [], definer: null, security: null, checkOption: null, algorithm: null, triggers: [], keptOnlyInPlace: [] };

function view(dialect: SchemaMetadata.Dialect, settings: unknown, definition: string): any {
  return {
    id: dialect === "mysql" ? "app/people" : "public/people",
    schema: dialect === "mysql" ? "app" : "public",
    name: "people",
    columns: [
      { name: "id", type: "integer", nullable: null },
      { name: "email", type: "text", nullable: null },
    ],
    definition,
    dependsOn: [{ schema: dialect === "mysql" ? "app" : "public", name: "User", kind: "table" }],
    settings,
  };
}

function build(dialect: SchemaMetadata.Dialect, installed: any, sql: string) {
  return proposalLib(dialect).buildViewProposal(
    { operation: "edit", id: installed.id, sql },
    {
      views: [installed],
      tables: [{ schema: installed.schema, name: "User" }],
      dialect,
      verifiedAt: "2026-12-12T10:00:00.000Z",
      target: { dialect, database: "localhost/app" },
      project: "acaraje",
    },
  );
}

describe("PostgreSQL", () => {
  const PG_DEFINITION = ' SELECT "User".id,\n    "User".email\n   FROM "User";';
  const granted = { ...NO_SETTINGS, options: ["security_barrier=true"], keptOnlyInPlace: ["privileges granted on it"] };

  test("an edit that keeps the existing columns first replaces the view in place, restating its options", () => {
    const result = build("postgresql", view("postgresql", granted, PG_DEFINITION), 'CREATE VIEW people AS SELECT id, email, name FROM "User"');
    expect(result.ok).toBe(true);
    expect(result.proposal.statements).toEqual(['CREATE OR REPLACE VIEW "public"."people" WITH (security_barrier=true) AS\nSELECT id, email, name FROM "User"']);
  });

  test("an edit that can't be made in place is refused when recreating would lose privileges", () => {
    const result = build("postgresql", view("postgresql", granted, PG_DEFINITION), 'CREATE VIEW people AS SELECT email FROM "User"');
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("privileges granted on it");
  });

  test("an edit is refused while the view's settings are unknown", () => {
    const result = build("postgresql", view("postgresql", null, PG_DEFINITION), 'CREATE VIEW people AS SELECT id, email, name FROM "User"');
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain("views sync");
  });
});

describe("MySQL", () => {
  test("an edit restates who the view runs as, how and its check option", () => {
    const settings = { ...NO_SETTINGS, definer: "report`er@%", security: "INVOKER", checkOption: "LOCAL", algorithm: "MERGE" };
    const result = build("mysql", view("mysql", settings, "select `app`.`User`.`id` AS `id`,`app`.`User`.`email` AS `email` from `app`.`User`"), "CREATE VIEW people AS SELECT id, email, name FROM User");
    expect(result.ok).toBe(true);
    expect(result.proposal.statements).toEqual([
      "CREATE OR REPLACE ALGORITHM = MERGE DEFINER = `report``er`@`%` SQL SECURITY INVOKER VIEW `app`.`people` AS\nSELECT id, email, name FROM User\nWITH LOCAL CHECK OPTION",
    ]);
  });
});
