/**
 * The global Audit Logs viewer: its page, sidebar link, hooks for both API layers and components
 * are generated and parse, and its display rules (fixed summaries, captured nulls apart from
 * uncaptured fields, unknown attribution) hold. The data it shows comes from the queries tested in
 * tests/audit-queries.test.ts and tests/audit-panel-e2e.test.ts.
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-audit-viewer-${api}-`));
  dirs.push(dir);
  generateComponents("Acaraje", api, dir);
  generateFrontEnd("Acaraje", dir);
  generateQuery(api, dir);
  return dir;
}

const VIEWER_FILES = [
  "app/acaraje/audit/page.tsx",
  "app/acaraje/audit/loading.tsx",
  "components/routes/audit/index.tsx",
  "components/routes/audit/event-detail.tsx",
  "components/routes/audit/audit-format.ts",
  "query/hooks/use-audit.ts",
];

describe.each(["rest", "trpc"] as ApiLayer[])("a %s panel", (api) => {
  const dir = panel(api);
  const read = (file: string) => fs.readFileSync(path.join(dir, file), "utf-8");

  test.each(VIEWER_FILES)("generates %s, and it parses", (file) => {
    const source = read(file);
    expect(() => transformSync(source, { filename: file, jsc: { parser: { syntax: "typescript", tsx: file.endsWith(".tsx") } } })).not.toThrow();
  });

  test("links Audit Logs from the sidebar's Audit group", () => {
    const sidebar = read("components/sidebar.tsx");
    expect(sidebar).toContain('const auditLogsHref = acarajePath("/audit");');
    expect(sidebar).toMatch(/<SubLink\s+href=\{auditLogsHref\}\s+label="Logs"/);
  });

  test("reads the log through this API layer's endpoints", () => {
    const hooks = read("query/hooks/use-audit.ts");
    if (api === "rest") {
      expect(hooks).toContain('"/api/audit?"');
      expect(hooks).toContain('"/api/audit/" + id');
    } else {
      expect(hooks).toContain("trpc.audit.list.queryOptions(");
      expect(hooks).toContain("trpc.audit.event.queryOptions(");
    }
  });

  test("tells apart unconfigured capture, an incompatible table, a failed query and an empty result", () => {
    const viewer = read("components/routes/audit/index.tsx");
    for (const title of [
      "Audit capture isn't set up",
      "The AuditLogs table isn't compatible",
      "The audit log couldn't be read",
      "No events match these filters",
      "No events yet",
    ]) {
      expect(viewer).toContain(title);
    }
  });

  test("tells a compatible table apart from active capture, naming the captured tables and when the catalog was read", () => {
    const viewer = read("components/routes/audit/index.tsx");
    expect(viewer).toContain('data?.setup.state === "ready" && <CaptureStatus capture={data.setup.capture} />');
    expect(viewer).toContain("No table is being captured");
    expect(viewer).toContain("Capturing changes to {joinNames(capture.tables)}. {readAt}");
    expect(viewer).toContain('"As of the trigger catalog read on " + formatOccurredAt(capture.inspectedAt)');
    expect(viewer).toContain("Which tables are captured is unknown");
    expect(viewer).toContain("npx acaraje triggers sync");
    expect(viewer).toContain("Nothing is recorded until a table has capture triggers.");
    expect(viewer).not.toContain("Capture is set up");
  });
});

describe("display rules", () => {
  const dir = panel("rest");
  const format = loadGeneratedModule(dir, "components/routes/audit/audit-format.ts");

  test("an event's summary uses fixed wording with the recorded count and field names", () => {
    expect(format.auditSummary({ operation: "UPDATE", affectedCount: 500, fields: ["status", "role"] })).toBe("500 records updated in status and role");
    expect(format.auditSummary({ operation: "UPDATE", affectedCount: 1, fields: ["status", "role", "name"] })).toBe("1 record updated in status, role and name");
    expect(format.auditSummary({ operation: "UPDATE", affectedCount: 3, fields: [] })).toBe("3 records updated, in no monitored field");
    expect(format.auditSummary({ operation: "INSERT", affectedCount: 1200, fields: ["name"] })).toBe("1,200 records created");
    expect(format.auditSummary({ operation: "DELETE", affectedCount: 2, fields: null })).toBe("2 records deleted (the changed fields can't be read)");
    // Another source's operation is shown as recorded.
    expect(format.auditSummary({ operation: "MERGE", affectedCount: 1, fields: [] })).toBe("1 record changed (MERGE)");
  });

  test("a captured null, a captured value and an uncaptured field read differently", () => {
    const values = { status: "SOLD", note: null, stock: 4, tags: ["a"] };
    expect(format.capturedCell(values, "note")).toEqual({ kind: "null" });
    expect(format.capturedCell(values, "status")).toEqual({ kind: "value", text: "SOLD" });
    expect(format.capturedCell(values, "stock")).toEqual({ kind: "value", text: "4" });
    expect(format.capturedCell(values, "tags")).toEqual({ kind: "value", text: '["a"]' });
    expect(format.capturedCell(values, "price")).toEqual({ kind: "uncaptured" });
    expect(format.capturedCell(undefined, "status")).toEqual({ kind: "uncaptured" });
  });

  test("a record shows the event's fields under their recorded names, then any other captured field", () => {
    expect(format.recordFields(["status"], { before: { status: "A", oldName: "x" }, after: { status: "B" } })).toEqual(["status", "oldName"]);
    expect(format.recordKeyLabel({ id: "42" })).toBe("id 42");
    expect(format.recordKeyLabel({ orderId: "42", line: "2" })).toBe("orderId 42 · line 2");
  });

  test("unknown attribution is shown as Unknown", () => {
    expect(format.actorLabel(null)).toBe("Unknown");
    expect(format.actorLabel("ana@example.com (u-7)")).toBe("ana@example.com (u-7)");
    expect(format.sourceLabel(null)).toBe("Unknown");
  });

  test("a period bound typed in local time becomes the instant the queries take", () => {
    expect(format.localInputToIso("")).toBeUndefined();
    expect(format.localInputToIso("not a date")).toBeUndefined();
    expect(format.localInputToIso("2026-03-02T10:30")).toBe(new Date(2026, 2, 2, 10, 30).toISOString());
  });
});
