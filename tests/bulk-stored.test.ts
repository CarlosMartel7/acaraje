/**
 * Stored values in Bulk Update results: a confirmed update reads its records back inside the same
 * transaction and reports the fields the database stored differently from what was submitted,
 * without changing the committed count. A cause (the table's triggers) is named only when the last
 * verified trigger catalog lists them. Run through the generated REST route on a real in-memory
 * SQLite database with a normalizing trigger.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../src/steps/generate-components";
import { generateCRUD } from "../src/steps/generate-crud";
import { sqlParser } from "../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

jest.setTimeout(120000);

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-bulk-stored-${label}-`));
  dirs.push(dir);
  return dir;
}

const TABLE = `
CREATE TABLE "Employee" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "nickname" TEXT,
  "salary" DECIMAL NOT NULL
);
`;
// SQLite can't rewrite NEW in a BEFORE trigger, so a normalizing trigger updates the row again.
const TRIGGER = `
CREATE TRIGGER "normalize_nickname" AFTER UPDATE OF "nickname" ON "Employee"
BEGIN UPDATE "Employee" SET "nickname" = upper(NEW."nickname") WHERE "id" = NEW."id"; END;
`;

const schemaFile = path.join(tmpDir("schema"), "schema.sql");
fs.writeFileSync(schemaFile, TABLE);
const schema = sqlParser(schemaFile, "Sqlite");
const dir = tmpDir("rest");
generateCRUD(schema, "pure-sql", "rest", dir);

function trigger(overrides: Record<string, unknown>) {
  return {
    id: "x",
    name: "normalize_nickname",
    schema: null,
    table: "Employee",
    timing: "AFTER",
    events: ["UPDATE"],
    level: "ROW",
    enabled: null,
    definition: null,
    function: null,
    ownership: { managed: false },
    missing: [],
    ...overrides,
  };
}
const verified = (triggers: unknown[]) => ({
  status: "verified",
  inspectedAt: "2026-12-01T00:00:00.000Z",
  catalog: { dialect: "sqlite", triggers, capabilities: [], unidentified: 0 },
});
const NOT_INSPECTED = { status: "unavailable", reason: "not inspected" };

describe("a confirmed update", () => {
  let db: any;
  let close: () => void;

  const commit = async (parsedTriggers: unknown, changes: unknown[]) => {
    const stubs = {
      "next/server": nextServerStub,
      "@/lib/db": { db },
      "@/lib/parsed-schema": { parsedSchema: schema },
      "@/lib/parsed-triggers": { parsedTriggers },
    };
    const { PATCH } = loadGeneratedModule(dir, "app/api/crud/Employee/route.ts", stubs);
    const request = { target: { mode: "selected", ids: ["1", "2"] }, changes };
    const review = (await PATCH({ json: async () => ({ intent: "preview", ...request }) } as any)).body.review;
    const reviewed = { ids: review.ids, current: Object.fromEntries(review.rows.map((row: any) => [row.id, row.current])) };
    return (await PATCH({ json: async () => ({ intent: "commit", ...request, reviewed }) } as any)).body;
  };

  beforeEach(async () => {
    ({ db, close } = createSqliteKysely(TABLE + TRIGGER));
    await db
      .insertInto("Employee")
      .values([
        { name: "Ana", salary: 1000 },
        { name: "Bo", salary: 1000, nickname: "BO" },
      ])
      .execute();
  });
  afterEach(() => close());

  test("reports a trigger-normalized value, names the trigger and keeps the committed count", async () => {
    const result = await commit(verified([trigger({})]), [{ field: "nickname", action: "set", value: "bo" }]);
    expect(result).toMatchObject({
      status: "updated",
      updated: ["1", "2"],
      counts: { updated: 2, match: 0 },
      stored: [
        { id: "1", fields: [{ field: "nickname", submitted: "bo", stored: "BO" }] },
        { id: "2", fields: [{ field: "nickname", submitted: "bo", stored: "BO" }] },
      ],
      triggers: ["normalize_nickname"],
    });
  });

  test("reports nothing when every value is stored as submitted", async () => {
    const result = await commit(verified([trigger({})]), [{ field: "salary", action: "set", value: 1200 }]);
    expect(result).toMatchObject({ status: "updated", counts: { updated: 2, match: 0 } });
    expect(result).not.toHaveProperty("stored");
    expect(result).not.toHaveProperty("triggers");
  });

  test("names no cause without a verified catalog", async () => {
    const result = await commit(NOT_INSPECTED, [{ field: "nickname", action: "set", value: "bo" }]);
    expect(result.stored).toHaveLength(2);
    expect(result).not.toHaveProperty("triggers");
  });
});

describe("which triggers are named", () => {
  const records = loadGeneratedModule(dir, "lib/crud/bulk-records.ts", {
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/parsed-triggers": { parsedTriggers: NOT_INSPECTED },
  });

  test("only enabled, non-audit triggers of that table that run on update", () => {
    const catalog = verified([
      trigger({ name: "before_trim", timing: "BEFORE" }),
      trigger({ name: "after_upper" }),
      trigger({ name: "disabled", enabled: false }),
      trigger({ name: "on_insert", events: ["INSERT"] }),
      trigger({ name: "unknown_events", events: [] }),
      trigger({ name: "acaraje_audit", ownership: { managed: true, kind: "audit", version: 1, evidence: "comment" } }),
      trigger({ name: "elsewhere", table: "Payroll" }),
    ]);
    // SQLite compares table names case-insensitively and has no schemas.
    const sqliteTable = records.bulkTableIdentity("sqlite", "employee", []);
    expect(records.updateTriggersOn(sqliteTable, catalog)).toEqual(["before_trim", "after_upper"]);
    expect(records.updateTriggersOn(sqliteTable, NOT_INSPECTED)).toEqual([]);
  });

  test("on the identified table only: its schema, and its name by the database's rules", () => {
    const catalog = verified([
      trigger({ name: "public_exact", schema: "public" }),
      trigger({ name: "public_lower", schema: "public", table: "employee" }),
      trigger({ name: "archive_exact", schema: "archive" }),
    ]);
    const postgres = records.bulkTableIdentity("postgresql", "Employee", [{ db_schema: "public" }]);
    expect(records.updateTriggersOn(postgres, catalog)).toEqual(["public_exact"]);
    // MySQL: case-insensitive names unless lower_case_table_names is 0.
    expect(records.updateTriggersOn(records.bulkTableIdentity("mysql", "Employee", [{ db_schema: "public", lower_names: 1 }]), catalog)).toEqual([
      "public_exact",
      "public_lower",
    ]);
    expect(records.updateTriggersOn(records.bulkTableIdentity("mysql", "Employee", [{ db_schema: "public", lower_names: 0 }]), catalog)).toEqual(["public_exact"]);
    // A table the database didn't resolve names nothing.
    expect(records.bulkTableIdentity("postgresql", "Employee", [])).toBeNull();
    expect(records.updateTriggersOn(null, catalog)).toEqual([]);
  });
});

describe("the panel", () => {
  const draft = loadGeneratedModule(dir, "lib/crud/bulk-draft.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });
  const review = {
    changes: [{ field: "nickname", label: "Nickname", action: "set", value: "bo" }],
    rows: [{ id: "1", label: "Ana", current: { nickname: null }, changes: ["nickname"], proposed: { nickname: "bo" } }],
    excluded: [],
  };
  const result = {
    status: "updated",
    updated: ["1"],
    matching: [],
    written: { "1": ["nickname"] },
    stored: [{ id: "1", fields: [{ field: "nickname", submitted: "bo", stored: "BO" }] }],
    counts: { updated: 1, match: 0 },
  };

  test("shows the stored value next to the submitted one, and the trigger only when named", () => {
    expect(draft.bulkOutcomeRows(review, result, new Set())[0]).toEqual({
      id: "1",
      label: "Ana",
      outcome: "updated",
      detail: "Updated Nickname",
      stored: ["Nickname: stored BO, submitted bo"],
    });
    expect(draft.storedDifferenceNote(result)).toBe("1 updated record holds values that differ from the ones submitted; the stored values are shown below.");
    expect(draft.storedDifferenceNote({ ...result, triggers: ["normalize_nickname"] })).toContain(
      "This table has triggers that run as records are updated (normalize_nickname)",
    );
    expect(draft.storedDifferenceNote({ ...result, stored: undefined })).toBeNull();
  });

  test("lists the differences in the outcome", () => {
    const out = tmpDir("panel");
    generateComponents("Acaraje", "rest", out);
    const view = fs.readFileSync(path.join(out, "components/routes/crud/[model]/bulk-update-panel.tsx"), "utf-8").replace(/\s+/g, " ");
    expect(view).toContain("setStoredNote(storedDifferenceNote(result));");
    expect(view).toContain("<OutcomeSummary rows={outcome} mode={mode} note={storedNote} />");
    expect(view).toContain("rows.filter((row) => row.stored).map((row) =>");
    expect(view).toContain('{row.stored!.join("; ")}');
  });
});
