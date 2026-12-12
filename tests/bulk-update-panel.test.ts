/**
 * Bulk Update's panel: the table's two entry points, the edit and review panel, its hooks for both
 * API layers, and the draft rules (lib/crud/bulk-draft.ts) that turn what the admin typed into the
 * request the server checks. The server side is tested in tests/bulk-records.test.ts and
 * tests/bulk-commit.test.ts.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { transformSync } from "@swc/core";

import { generateComponents } from "../src/steps/generate-components";
import { generateCRUD } from "../src/steps/generate-crud";
import { generateFrontEnd } from "../src/steps/generate-front-end";
import { generateQuery } from "../src/steps/generate-query";
import { sqlParser } from "../src/steps/sql-parser";
import { ApiLayer } from "../src/shared/api-layer";
import { loadGeneratedModule } from "./helpers/generated-module";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-bulk-panel-${label}-`));
  dirs.push(dir);
  return dir;
}

function panel(api: ApiLayer): string {
  const dir = tmpDir(api);
  generateComponents("Acaraje", api, dir);
  generateFrontEnd("Acaraje", dir);
  generateQuery(api, dir);
  return dir;
}

const VIEW_FILES = [
  "components/routes/crud/[model]/index.tsx",
  "components/routes/crud/[model]/[[api-calls]].tsx",
  "components/routes/crud/[model]/bulk-update-panel.tsx",
  "components/routes/crud/[model]/filter-bar.tsx",
  "query/hooks/use-crud.ts",
];

describe.each(["rest", "trpc"] as ApiLayer[])("a %s panel", (api) => {
  const dir = panel(api);
  const source = (file: string) => fs.readFileSync(path.join(dir, file), "utf-8");
  // The generated code is formatted, so its text is compared with whitespace collapsed.
  const read = (file: string) => source(file).replace(/\s+/g, " ");

  test.each(VIEW_FILES)("generates %s, and it parses", (file) => {
    const text = source(file);
    expect(() => transformSync(text, { filename: file, jsc: { parser: { syntax: "typescript", tsx: file.endsWith(".tsx") } } })).not.toThrow();
  });

  test("offers Update selected with the selection and Update by filter beside the filters, explaining when the model can't", () => {
    const table = read("components/routes/crud/[model]/index.tsx");
    expect(table).toMatch(/\{selectedIds\.size > 0 && \(\s*<Explained reason=\{bulkBlocked\}>[\s\S]*?Update \{selectedIds\.size\} selected/);
    expect(table).toMatch(/<FilterBar[\s\S]*?\/>\s*<\/div>\s*<Explained reason=\{bulkBlocked\}>[\s\S]*?Update by filter/);
    expect(table).toContain('const bulkBlocked = bulk === null ? "Loading the schema…" : bulk.available ? null : bulk.reason;');
    // The panel gets the selection and the active filters; closing it leaves both as they were.
    expect(table).toMatch(/<BulkUpdatePanel[\s\S]*?selectedIds=\{Array\.from\(selectedIds\)\}[\s\S]*?filters=\{filters\}[\s\S]*?onClose=\{\(\) => setBulkMode\(null\)\}/);

    const calls = read("components/routes/crud/[model]/[[api-calls]].tsx");
    expect(calls).toMatch(/findBulkModel\(buildBulkSchema\(schemaData\), modelDef\.name\)/);
  });

  test("edits its own copy of the table's filters with the table's filter editor", () => {
    const filterBar = read("components/routes/crud/[model]/filter-bar.tsx");
    expect(filterBar).toContain("export function FilterGroupEditor(");
    const view = read("components/routes/crud/[model]/bulk-update-panel.tsx");
    expect(view).toContain("useState<Crud.FilterGroup>(() => structuredClone(filters))");
    expect(view).toMatch(/<FilterGroupEditor schema=\{filterSchema\} model=\{filterModel\.name\} group=\{filterDraft\} depth=\{0\} onChange=\{setFilterDraft\} \/>/);
    expect(view).toContain('target: BulkTarget = mode === "selected" ? { mode: "selected", ids: selectedIds } : { mode: "filter", filters: bulkTargetFilter(filterDraft) }');
  });

  test("reviews before confirming, explains empty and already-matching batches, and asks again for a whole-table filter", () => {
    const view = read("components/routes/crud/[model]/bulk-update-panel.tsx");
    for (const text of [
      "Review update",
      "Nothing is written until you confirm.",
      "No records are targeted, so there is nothing to update. Go back to change the target.",
      "Every targeted record already holds these values, so there is nothing to update.",
      "This filter matches every {model} record. Update all {review.counts.target} of them.",
      "Back to edit",
      "Fields that can't be changed in bulk",
      "Current date is now ",
      "Nothing was changed. The highlighted records changed since the review or can't take these values.",
    ]) {
      expect(view).toContain(text);
    }
    expect(view).toContain("const confirmBlocked = !review || nothingToChange || (review.matchesAll && !wholeTableConfirmed) || conflicts.length > 0;");
    // One request at a time: both actions wait while either is pending.
    expect(view).toContain("const pending = previewMutation.isPending || commitMutation.isPending;");
    expect(view).toContain("disabled={pending || confirmBlocked}");
    // A confirmed update carries back the reviewed ids, values and date.
    expect(view).toMatch(/ids: review\.ids,\s*\.\.\.\(review\.today \? \{ today: review\.today \} : \{\}\),\s*current: Object\.fromEntries\(review\.rows\.map\(\(row\) => \[row\.id, row\.current\]\)\)/);
  });

  test("previews and commits through this API layer, refreshing the list after an update", () => {
    const hooks = read("query/hooks/use-crud.ts");
    if (api === "rest") {
      expect(hooks).toContain('method: "PATCH", body: { intent: "preview", ...request }');
      expect(hooks).toContain('method: "PATCH", body: { intent: "commit", ...request }');
      expect(hooks).toContain("its protected route predates Bulk Update");
      expect(hooks).toMatch(/if \(result\.status === "updated"\) \{? ?queryClient\.invalidateQueries\(\{ queryKey: queryKeys\.crud\.all\(model\) \}\)/);
      expect(read("lib/query/api.ts")).toContain('method: "POST" | "PUT" | "PATCH" | "DELETE"');
    } else {
      expect(hooks).toContain("trpcClient.crud.bulkPreview.mutate({ model, ...request })");
      expect(hooks).toContain("trpcClient.crud.bulkUpdate.mutate({ model, ...request })");
      expect(hooks).toMatch(/if \(result\.status === "updated"\) \{? ?queryClient\.invalidateQueries\(modelFilter\)/);
    }
  });
});

describe("the draft", () => {
  const schemaFile = path.join(tmpDir("schema"), "schema.sql");
  fs.writeFileSync(
    schemaFile,
    `CREATE TABLE "Employee" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "nickname" TEXT,
  "headcount" INTEGER NOT NULL,
  "budget" DECIMAL,
  "ratio" REAL NOT NULL,
  "active" BOOLEAN NOT NULL,
  "grade" TEXT NOT NULL, -- @enum TIER_1 | TIER_2
  "reviewedOn" DATE,
  "startsAt" DATETIME
);`,
  );
  const schema = sqlParser(schemaFile, "Sqlite");
  const libDir = tmpDir("lib");
  generateCRUD(schema, "pure-sql", "rest", libDir);
  const stubs = { "@/lib/parsed-schema": { parsedSchema: schema } };
  const bulk = loadGeneratedModule(libDir, "lib/crud/bulk-update.ts", stubs);
  const draft = loadGeneratedModule(libDir, "lib/crud/bulk-draft.ts", stubs);
  const config = bulk.findBulkModel(bulk.buildBulkSchema(schema), "Employee");
  const field = (name: string) => config.fields.find((f: { name: string }) => f.name === name);

  test("offers Clear only on nullable fields and Current date only on date-only fields", () => {
    const actions = (name: string) => draft.bulkActionsFor(field(name)).map((a: { action: string }) => a.action);
    expect(actions("name")).toEqual(["set"]);
    expect(actions("nickname")).toEqual(["set", "clear"]);
    expect(actions("reviewedOn")).toEqual(["set", "clear", "today"]);
    expect(actions("startsAt")).toEqual(["set", "clear"]);
  });

  test("starts booleans, enums and text with a sensible value", () => {
    expect(draft.initialBulkText(field("active"))).toBe("true");
    expect(draft.initialBulkText(field("grade"))).toBe("TIER_1");
    expect(draft.initialBulkText(field("name"))).toBe("");
  });

  test("types each value as the server reads it, keeping text it can't read for the server to explain", () => {
    expect(draft.bulkRawValue(field("headcount"), " 12 ")).toBe(12);
    expect(draft.bulkRawValue(field("headcount"), "twelve")).toBe("twelve");
    expect(draft.bulkRawValue(field("ratio"), "0.5")).toBe(0.5);
    expect(draft.bulkRawValue(field("budget"), " 1200.50 ")).toBe("1200.50");
    expect(draft.bulkRawValue(field("active"), "false")).toBe(false);
    expect(draft.bulkRawValue(field("name"), "")).toBe("");
    expect(draft.bulkRawValue(field("reviewedOn"), "2024-05-31")).toBe("2024-05-31");
    expect(draft.bulkRawValue(field("startsAt"), "2024-05-31T09:30")).toBe(new Date("2024-05-31T09:30").toISOString());
  });

  test("builds the assignments in the order the fields were added, and the server accepts them", () => {
    const changes = draft.bulkAssignments(config.fields, [
      { field: "name", action: "set", text: "" },
      { field: "nickname", action: "clear", text: "ignored" },
      { field: "reviewedOn", action: "today", text: "" },
      { field: "headcount", action: "set", text: "3" },
    ]);
    expect(changes).toEqual([
      { field: "name", action: "set", value: "" },
      { field: "nickname", action: "clear" },
      { field: "reviewedOn", action: "today" },
      { field: "headcount", action: "set", value: 3 },
    ]);
    expect(bulk.parseBulkPatch(config, changes, "2024-05-31").ok).toBe(true);
  });

  test("sends only complete filter conditions", () => {
    const group = {
      type: "group",
      combinator: "and",
      children: [
        { field: "name", operator: "contains", value: "an" },
        { field: "headcount", operator: "gt", value: "" },
      ],
    };
    expect(draft.bulkTargetFilter(group)).toEqual({ type: "group", combinator: "and", children: [{ field: "name", operator: "contains", value: "an" }] });
    expect(draft.bulkTargetFilter({ type: "group", combinator: "or", children: [] })).toEqual({ type: "group", combinator: "or", children: [] });
  });

  test("describes values, changes and filters for the review", () => {
    expect(draft.describeBulkValue(null)).toBe("NULL");
    expect(draft.describeBulkValue("")).toBe("“” (empty)");
    expect(draft.describeBulkValue(false)).toBe("false");
    expect(draft.describeProposedChange({ field: "nickname", label: "Nickname", action: "clear", value: null })).toBe("cleared to NULL");
    expect(draft.describeProposedChange({ field: "reviewedOn", label: "Reviewed On", action: "today", value: "2024-05-31" })).toBe("Current date (2024-05-31)");
    expect(draft.describeProposedChange({ field: "name", label: "Name", action: "set", value: "" })).toBe("set to “” (empty)");
    expect(
      draft.describeFilter({
        type: "group",
        combinator: "and",
        children: [
          { field: "headcount", operator: "gte", value: "10" },
          { type: "group", combinator: "or", not: true, children: [{ field: "name", operator: "startsWith", value: "A" }] },
          { type: "relation", relation: "projects", mode: "none" },
        ],
      }),
    ).toBe('headcount ≥ "10" AND (NOT (name starts with "A")) AND none projects');
  });

  test("puts field problems beside their field and the rest above the form", () => {
    expect(draft.groupBulkIssues([{ field: "name", message: "a" }, { message: "b" }, { field: "name", message: "c" }])).toEqual({ byField: { name: ["a", "c"] }, general: ["b"] });
  });
});
