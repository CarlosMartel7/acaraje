/**
 * After a confirmed Bulk Update: the per-record outcomes, the selection it leaves, one request per
 * confirmation, and the unverified outcome after a lost response, which reloads and asks for a
 * fresh review instead of resending. The written fields come from the server
 * (tests/bulk-commit.test.ts); this covers the panel's rules and wiring.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../src/steps/generate-components";
import { generateCRUD } from "../src/steps/generate-crud";
import { sqlParser } from "../src/steps/sql-parser";
import { loadGeneratedModule } from "./helpers/generated-module";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-bulk-outcome-${label}-`));
  dirs.push(dir);
  return dir;
}

const schemaFile = path.join(tmpDir("schema"), "schema.sql");
fs.writeFileSync(schemaFile, `CREATE TABLE "Employee" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "salary" DECIMAL NOT NULL);`);
const schema = sqlParser(schemaFile, "Sqlite");
const libDir = tmpDir("lib");
generateCRUD(schema, "pure-sql", "rest", libDir);
const draft = loadGeneratedModule(libDir, "lib/crud/bulk-draft.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });

const review = {
  model: "Employee",
  target: "selected",
  changes: [{ field: "salary", label: "Salary", action: "set", value: "1200" }],
  ids: ["1", "2"],
  rows: [
    { id: "1", label: "Ana", current: { salary: "1000" }, changes: ["salary"], proposed: { salary: "1200" } },
    { id: "2", label: "Bo", current: { salary: "1200" }, changes: [], proposed: { salary: "1200" } },
  ],
  excluded: [{ id: "3", reason: "missing" }],
  counts: { target: 2, change: 1, match: 1, excluded: 1 },
  matchesAll: false,
  limit: 100,
};
const result = { status: "updated", model: "Employee", updated: ["1"], matching: ["2"], written: { "1": ["salary"] }, counts: { updated: 1, match: 1 } };

test("lists every addressed record with its outcome", () => {
  expect(draft.bulkOutcomeRows(review, result, new Set(["4"]))).toEqual([
    { id: "1", label: "Ana", outcome: "updated", detail: "Updated Salary" },
    { id: "2", label: "Bo", outcome: "matching", detail: "Already held these values" },
    { id: "3", outcome: "excluded", detail: "Excluded: no longer exists" },
    { id: "4", outcome: "excluded", detail: "Excluded by you" },
  ]);
});

test("clears processed records from the selection and keeps the excluded ones", () => {
  expect([...draft.remainingSelection(["1", "2", "3", "4"], result)]).toEqual(["3", "4"]);
});

test("only a 4xx answer counts as a refusal; anything else leaves the outcome unverified", () => {
  expect(draft.isDefiniteRefusal({ status: 409 })).toBe(true);
  expect(draft.isDefiniteRefusal({ data: { httpStatus: 400 } })).toBe(true);
  expect(draft.isDefiniteRefusal({ status: 500 })).toBe(false);
  expect(draft.isDefiniteRefusal({ data: { httpStatus: 502 } })).toBe(false);
  expect(draft.isDefiniteRefusal(new TypeError("Failed to fetch"))).toBe(false);
  expect(draft.isDefiniteRefusal(null)).toBe(false);
});

describe("the panel", () => {
  const dir = tmpDir("panel");
  generateComponents("Acaraje", "rest", dir);
  const read = (file: string) => fs.readFileSync(path.join(dir, "components/routes/crud/[model]", file), "utf-8").replace(/\s+/g, " ");
  const view = read("bulk-update-panel.tsx");

  test("shows the outcome with an expandable list of records, and keeps excluded ones selected", () => {
    expect(view).toContain('setOutcome(bulkOutcomeRows(review, result, excludedIds)); setStoredNote(storedDifferenceNote(result)); setStage("done"); onUpdated(result);');
    expect(view).toContain("Each record ({rows.length})");
    expect(view).toContain("Updated and matching records were cleared from the selection; excluded ones stay selected.");
    const table = read("index.tsx");
    expect(table).toContain('onUpdated={(result) => bulkMode === "selected" && setSelectedIds(remainingSelection(selectedIds, result))}');
    expect(table).toContain("onReload={fetchData}");
  });

  test("sends one request per confirmation", () => {
    expect(view).toContain("if (!review || !reviewedRequest || submitting.current) { return; } submitting.current = true;");
  });

  test("after a lost response, reloads and asks for a fresh review instead of resending", () => {
    expect(view).toMatch(/if \(isDefiniteRefusal\(err\)\) \{[^}]*return; \}[^;]*setReview\(null\); onReload\(\); await reviewAgainWithin\(review\);/);
    expect(view).toContain("The update's outcome couldn't be verified: it may or may not have been saved.");
  });
});
