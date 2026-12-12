/**
 * Regression (PR #37 audit, finding 2): Confirm could save a value other than the one the review
 * showed. While a slow preview loaded, the form stayed editable; when the review arrived, Confirm
 * built its request from the form as it was then, so a review of "A" confirmed "B".
 *
 * A review answers one request, and Confirm sends that request. A review that arrives after its
 * draft changed is discarded instead of shown. Runs the generated panel's own code with a delayed
 * preview response (tests/helpers/component-harness.ts).
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../../src/steps/generate-components";
import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { Element, Rendered, anyHostElement, deferred, hostElements, renderComponent } from "../helpers/component-harness";
import { loadGeneratedModule } from "../helpers/generated-module";

jest.setTimeout(120000);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-bulk-reviewed-request-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const schemaFile = path.join(dir, "schema.sql");
fs.writeFileSync(schemaFile, `CREATE TABLE "Employee" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "name" TEXT NOT NULL\n);`);
const schema = sqlParser(schemaFile, "Sqlite");
generateCRUD(schema, "pure-sql", "rest", dir);
generateComponents("Acaraje", "rest", dir);
const bulk = loadGeneratedModule(dir, "lib/crud/bulk-update.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });
const config = bulk.findBulkModel(bulk.buildBulkSchema(schema), "Employee");

/** A mutation hook whose responses the test sends when it chooses. */
function mutation() {
  const calls: { request: any; resolve: (value: unknown) => void; done: boolean }[] = [];
  const hook = {
    get isPending() {
      return calls.some((call) => !call.done);
    },
    mutateAsync: (request: unknown) => {
      const response = deferred<unknown>();
      const call = { request: structuredClone(request), resolve: response.resolve, done: false };
      calls.push(call);
      return response.promise.finally(() => (call.done = true));
    },
  };
  return { calls, hook };
}

/** A ready review of setting Name to `value` on Employees 1 and 2. */
const readyFor = (value: string) => ({
  status: "ready",
  review: {
    model: "Employee",
    target: "selected",
    changes: [{ field: "name", label: "Name", action: "set", value }],
    ids: ["1", "2"],
    rows: ["1", "2"].map((id) => ({ id, label: `Employee ${id}`, current: { name: `Employee ${id}` }, changes: ["name"], proposed: { name: value } })),
    excluded: [],
    counts: { target: 2, change: 2, match: 0, excluded: 0 },
    matchesAll: false,
    limit: 100,
  },
});

function openPanel() {
  const preview = mutation();
  const commit = mutation();
  (globalThis as any).document = { body: {} };
  const panel = renderComponent(
    dir,
    "components/routes/crud/[model]/bulk-update-panel.tsx",
    { model: "Employee", mode: "selected", selectedIds: ["1", "2"], filters: { type: "group", combinator: "and", children: [] }, config, onUpdated: () => {}, onReload: () => {}, onClose: () => {} },
    {
      "@/components/ui/button": hostElements("Button"),
      "@/components/ui/card": hostElements("Card"),
      "@/components/ui/checkbox": hostElements("Checkbox"),
      "@/components/ui/input": hostElements("Input"),
      "@/components/ui/select": hostElements("Select", "SelectContent", "SelectItem", "SelectTrigger", "SelectValue"),
      "@/lib/notify": { notify: { success: () => {}, error: () => {} } },
      "@/lib/utils": { cn: (...names: unknown[]) => names.filter(Boolean).join(" ") },
      "@/query/hooks/use-crud": { useCrudBulkPreview: () => preview.hook, useCrudBulkUpdate: () => commit.hook },
      "@/query/hooks/use-schemas": { useSchemas: () => ({ data: null }) },
      "@/lib/parsed-schema": { parsedSchema: schema },
      "lucide-react": anyHostElement,
      "react-dom": { createPortal: (node: unknown) => node },
      "./filter-bar": hostElements("FilterGroupEditor"),
    },
  );
  return { panel, preview, commit };
}

const contains = (element: Element, predicate: (child: Element) => boolean): boolean =>
  element.children.some((child) => typeof child !== "string" && (predicate(child) || contains(child, predicate)));
const button = (panel: Rendered, label: string) => panel.find((e) => e.type === "Button" && panel.text(e) === label, `"${label}" button`);
const buttons = (panel: Rendered, label: string) => panel.findAll((e) => e.type === "Button" && panel.text(e) === label);

function setName(panel: Rendered, value: string) {
  panel.find((e) => e.type === "Input" && e.props["aria-label"] === "Name value", "Name input").props.onChange({ target: { value } });
}

function addName(panel: Rendered) {
  const add = panel.find((e) => e.type === "Select" && contains(e, (c) => c.type === "SelectTrigger" && c.props["aria-label"] === "Add a field"), "Add a field");
  add.props.onValueChange("name");
}

test("a review that arrives after its draft changed is discarded, and Confirm sends the reviewed request", async () => {
  const { panel, preview, commit } = openPanel();
  addName(panel);
  setName(panel, "A");
  void button(panel, "Review update").props.onClick();
  expect(preview.calls.map((call) => call.request.changes)).toEqual([[{ field: "name", action: "set", value: "A" }]]);

  // The admin edits the value while the review loads; the review of "A" then arrives.
  setName(panel, "B");
  preview.calls[0].resolve(readyFor("A"));
  await panel.settle();
  expect(buttons(panel, "Update 2 records")).toEqual([]);
  expect(panel.text()).toContain("The update changed while its review was loading, so that review was discarded. Review it again.");

  // Reviewing again reviews "B", and Confirm sends exactly that reviewed request.
  void button(panel, "Review update").props.onClick();
  expect(preview.calls[1].request.changes).toEqual([{ field: "name", action: "set", value: "B" }]);
  preview.calls[1].resolve(readyFor("B"));
  await panel.settle();
  void button(panel, "Update 2 records").props.onClick();
  const { reviewed, ...sent } = commit.calls[0].request;
  expect(sent).toEqual(preview.calls[1].request);
  expect(reviewed.ids).toEqual(["1", "2"]);
});
