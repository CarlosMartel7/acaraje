/**
 * Record History's view: the record page's History tab, its hooks for both API layers, the links
 * into Audit Logs, and its display rules (titles, value formatting, recorded names). The data it
 * shows comes from the query tested in tests/record-history-queries.test.ts and through the
 * panel's endpoints in tests/audit-panel-e2e.test.ts and tests/audit-db.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { transformSync } from "@swc/core";

import { generateComponents } from "../src/steps/generate-components";
import { generateFrontEnd } from "../src/steps/generate-front-end";
import { generateQuery } from "../src/steps/generate-query";
import { ApiLayer } from "../src/shared/api-layer";
import { loadGeneratedModule } from "./helpers/generated-module";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function panel(api: ApiLayer): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-record-history-${api}-`));
  dirs.push(dir);
  generateComponents("Acaraje", api, dir);
  generateFrontEnd("Acaraje", dir);
  generateQuery(api, dir);
  return dir;
}

const VIEW_FILES = [
  "components/routes/crud/[model]/edit/index.tsx",
  "components/routes/crud/[model]/edit/[[api-calls]].tsx",
  "components/routes/crud/[model]/edit/record-history.tsx",
  "components/routes/crud/[model]/edit/revert-edit.tsx",
  "app/acaraje/audit/page.tsx",
  "query/hooks/use-audit.ts",
];

describe.each(["rest", "trpc"] as ApiLayer[])("a %s panel", (api) => {
  const dir = panel(api);
  const read = (file: string) => fs.readFileSync(path.join(dir, file), "utf-8");

  test.each(VIEW_FILES)("generates %s, and it parses", (file) => {
    const source = read(file);
    expect(() => transformSync(source, { filename: file, jsc: { parser: { syntax: "typescript", tsx: file.endsWith(".tsx") } } })).not.toThrow();
  });

  test("puts History beside the record's details, keeping the form mounted and loading history only while open", () => {
    const page = read("components/routes/crud/[model]/edit/index.tsx");
    expect(page).toContain('<TabsTrigger value="history">History</TabsTrigger>');
    expect(page).toMatch(/<TabsContent value="details" forceMount/);
    expect(page).toMatch(/<TabsContent value="history">\s*<RecordHistory/);
  });

  test("reads the history through this API layer, page by page, never fresh for long, and invalidates it after a save", () => {
    const hooks = read("query/hooks/use-audit.ts");
    if (api === "rest") {
      expect(hooks).toContain('"/api/audit/history?"');
      expect(hooks).toContain("queryKeys.audit.history(model, id)");
    } else {
      expect(hooks).toContain("trpc.audit.history.infiniteQueryOptions(");
      expect(hooks).toContain("trpc.audit.history.infiniteQueryKey({ model, id })");
    }
    expect(hooks).toContain("lastPage.nextCursor ?? undefined");
    expect(hooks).toContain("staleTime: 0");
    const calls = read("components/routes/crud/[model]/edit/[[api-calls]].tsx");
    expect(calls).toMatch(/await notify\.track\(updateMutation\.mutateAsync\(data\)[\s\S]*?\);\s*void invalidateHistory\(model, id\);/);
  });

  test("offers Revert only on edits the server marked revertible, reviews current and restored values, and asks again after a change", () => {
    const view = read("components/routes/crud/[model]/edit/record-history.tsx");
    expect(view).toContain("event.revertible && onRevert");
    expect(view).toMatch(/\{reverting && \(?\s*<RevertEditDialog\s+model=\{model\}\s+id=\{id\}\s+event=\{reverting\}/);
    const dialog = read("components/routes/crud/[model]/edit/revert-edit.tsx");
    for (const text of ["Revert this edit?", "Current value", "Restored value", "Revert edit", "Cancel", "This record changed since you opened this review"]) {
      expect(dialog).toContain(text);
    }
    // A stale review is read again for a fresh confirmation; success says so without another action.
    expect(dialog).toMatch(/reasonOf\(err\) === "changed"[\s\S]*?await preview\.refetch\(\)/);
    expect(dialog).toMatch(/notify\.success\(\{\s*title: "Edit reverted",/);
    expect(dialog).not.toContain("action:");

    const hooks = read("query/hooks/use-audit.ts");
    if (api === "rest") {
      expect(hooks).toContain('"/api/audit/history/restore?"');
      expect(hooks).toContain('fetch("/api/audit/history/restore", {');
      expect(hooks).toContain("queryKeys.crud.all(model)");
    } else {
      expect(hooks).toContain("trpc.audit.restorePreview.queryOptions(");
      expect(hooks).toMatch(/trpcClient\.audit\.restore\.mutate\(\{\s*model,\s*id,\s*event: eventId,\s*version,?\s*\}\)/);
      expect(hooks).toContain("?.data?.reason");
    }
  });

  test("tells apart an unidentifiable model, unconfigured capture, an incompatible table, a failed query, an uncaptured table and no events", () => {
    const view = read("components/routes/crud/[model]/edit/record-history.tsx");
    for (const text of [
      "History isn't available for this model",
      "Audit capture isn't set up",
      "The AuditLogs table isn't compatible",
      "The history couldn't be loaded",
      "This table isn't being captured",
      "No change to this record has been recorded yet",
      "Load more",
      "Refresh",
    ]) {
      expect(view).toContain(text);
    }
  });

  test("links each event, the record's events and identity gaps to Audit Logs", () => {
    const view = read("components/routes/crud/[model]/edit/record-history.tsx");
    expect(view).toContain("acarajePath(auditLogsPath({ event: event.id }))");
    expect(view).toContain("auditLogsPath({ table: identity.table, record: Object.values(identity.key)[0] })");
    expect(view).toContain("auditLogsPath({ table, record: event.keyChangedFrom })");
    expect(view).toContain("auditLogsPath({ event: previousRecord.eventId })");
    // A record created on, or moved into, a key an earlier record had: the earlier events are named.
    expect(view).toContain('previousRecord.boundary === "deletion"');
    expect(view).toContain('previousRecord.boundary === "creation" ? "was created" : "took this key"');
    const page = read("app/acaraje/audit/page.tsx");
    expect(page).toContain("initialEvent={Number.isSafeInteger(event) && event > 0 ? event : null}");
    expect(page).toContain("initialTable={one(search.table)}");
  });
});

describe("display rules", () => {
  const dir = panel("rest");
  const format = loadGeneratedModule(dir, "components/routes/audit/audit-format.ts");
  const title = (event: Record<string, unknown>) =>
    format.historyTitle({ operation: "UPDATE", action: null, captureMode: "Detailed", affectedCount: 1, fields: [], payloadError: null, ...event });

  test("an item is titled from the record's own change", () => {
    expect(title({ fields: ["price"] })).toBe("Price updated");
    expect(title({ fields: ["unitPrice", "stock_level"] })).toBe("Unit price and stock level updated");
    expect(title({ fields: ["a", "b", "c", "d"] })).toBe("4 fields updated");
    expect(title({ fields: [] })).toBe("Record updated");
    expect(title({ fields: ["price"], payloadError: "the payload is not valid JSON" })).toBe("Record updated");
    expect(title({ operation: "INSERT" })).toBe("Record created");
    expect(title({ operation: "INSERT", action: "Import" })).toBe("Record imported");
    expect(title({ operation: "INSERT", action: "Duplicate" })).toBe("Record created as a copy");
    expect(title({ operation: "DELETE" })).toBe("Record deleted");
    expect(title({ operation: "MERGE" })).toBe("Record changed (MERGE)");
  });

  test("a Summary event only says the record took part, whatever the batch's fields", () => {
    expect(title({ captureMode: "Summary", affectedCount: 500, fields: ["status"] })).toBe("Part of a change of 500 records (updated)");
    expect(title({ captureMode: "Summary", affectedCount: 1, operation: "DELETE" })).toBe("Part of a change (deleted)");
  });

  test("recorded field names read as words", () => {
    expect(format.humanizeField("price")).toBe("Price");
    expect(format.humanizeField("unitPrice")).toBe("Unit price");
    expect(format.humanizeField("created_at")).toBe("Created at");
    expect(format.humanizeField("__")).toBe("__");
  });

  test("values follow the table's conventions by schema type; others stay as recorded", () => {
    const instant = "2026-03-02T10:30:00.000Z";
    expect(format.formatHistoryValue(instant, "DateTime")).toBe(new Date(instant).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }));
    expect(format.formatHistoryValue("2026-03-02T10:30:00-03:00", "TIMESTAMPTZ")).toBe(new Date("2026-03-02T13:30:00Z").toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }));
    // A zoneless date-time was stored as written; a field no longer in the schema has no type.
    expect(format.formatHistoryValue("2026-03-02 10:30:00", "DATETIME")).toBe("2026-03-02 10:30:00");
    expect(format.formatHistoryValue(instant)).toBe(instant);
    expect(format.formatHistoryValue(true, "Boolean")).toBe("true");
    expect(format.formatHistoryValue(0, "Boolean")).toBe("0");
    expect(format.formatHistoryValue(19.9, "Float")).toBe("19.9");
    expect(format.formatHistoryValue({ tags: ["a"] }, "Json")).toBe('{"tags":["a"]}');
    expect(format.LONG_VALUE).toBe(120);
  });

  test("links into Audit Logs carry the event and the record's filters", () => {
    expect(format.auditLogsPath({ event: 42 })).toBe("/audit?event=42");
    expect(format.auditLogsPath({ table: "Product", record: "7" })).toBe("/audit?table=Product&record=7");
    expect(format.auditLogsPath({ table: "Order Items", record: "a&b" })).toBe("/audit?table=Order+Items&record=a%26b");
    expect(format.auditLogsPath({})).toBe("/audit");
  });
});
