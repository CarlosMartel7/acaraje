import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../../src/steps/generate-components";
import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { Element, Rendered, anyHostElement, deferred, hostElements, renderComponent } from "./component-harness";
import { loadGeneratedModule } from "./generated-module";

// The generated Bulk Update panel (components/routes/crud/[model]/bulk-update-panel.tsx) run through
// tests/helpers/component-harness.ts, for an Employee model with a required `name`, with preview
// and commit responses the test sends when it chooses.

const dirs: string[] = [];

/** Removes the panels' generated folders. */
export function cleanupBulkPanels(): void {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

let generated: { dir: string; schema: any; config: any; resolveFilters: unknown } | undefined;

function panelApp() {
  if (generated) return generated;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-bulk-panel-"));
  dirs.push(dir);
  const schemaFile = path.join(dir, "schema.sql");
  fs.writeFileSync(schemaFile, `CREATE TABLE "Employee" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "name" TEXT NOT NULL\n);`);
  const schema = sqlParser(schemaFile, "Sqlite");
  generateCRUD(schema, "pure-sql", "rest", dir);
  generateComponents("Acaraje", "rest", dir);
  const bulk = loadGeneratedModule(dir, "lib/crud/bulk-update.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });
  // The filter editor is shown (the schema lookups answer); the filter rules themselves are real.
  const filters = loadGeneratedModule(dir, "lib/crud/resolve-filters.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });
  const resolveFilters = { ...filters, buildFilterSchema: () => ({}), findModelConfig: () => ({ name: "Employee" }) };
  generated = { dir, schema, config: bulk.findBulkModel(bulk.buildBulkSchema(schema), "Employee"), resolveFilters };
  return generated;
}

/** A mutation hook whose responses the test sends (or fails) when it chooses. */
function mutation() {
  const calls: { request: any; resolve: (value: unknown) => void; reject: (reason: unknown) => void; done: boolean }[] = [];
  const hook = {
    get isPending() {
      return calls.some((call) => !call.done);
    },
    mutateAsync: (request: unknown) => {
      const response = deferred<unknown>();
      const call = { request: structuredClone(request), resolve: response.resolve, reject: response.reject, done: false };
      calls.push(call);
      return response.promise.finally(() => (call.done = true));
    },
  };
  return { calls, hook };
}

/** A ready review of setting Name to `value` on `ids`. */
export function readyFor(value: string, ids: string[] = ["1", "2"], target: "selected" | "filter" = "selected") {
  return {
    status: "ready",
    review: {
      model: "Employee",
      target,
      changes: [{ field: "name", label: "Name", action: "set", value }],
      ids,
      rows: ids.map((id) => ({ id, label: `Employee ${id}`, current: { name: `Employee ${id}` }, changes: ["name"], proposed: { name: value } })),
      excluded: [],
      counts: { target: ids.length, change: ids.length, match: 0, excluded: 0 },
      matchesAll: false,
      limit: 100,
    },
  };
}

export interface BulkPanelOptions {
  mode?: "selected" | "filter";
  selectedIds?: string[];
  filters?: unknown;
}

/** Opens the panel, with every call it makes to its callbacks recorded. */
export function openBulkPanel(options: BulkPanelOptions = {}) {
  const { dir, schema, config, resolveFilters } = panelApp();
  const preview = mutation();
  const commit = mutation();
  const reloads: number[] = [];
  (globalThis as any).document = { body: {} };
  const panel = renderComponent(
    dir,
    "components/routes/crud/[model]/bulk-update-panel.tsx",
    {
      model: "Employee",
      mode: options.mode ?? "selected",
      selectedIds: options.selectedIds ?? ["1", "2"],
      filters: options.filters ?? { type: "group", combinator: "and", children: [] },
      config,
      onUpdated: () => {},
      onReload: () => reloads.push(Date.now()),
      onClose: () => {},
    },
    {
      "@/components/ui/button": hostElements("Button"),
      "@/components/ui/card": hostElements("Card"),
      "@/components/ui/checkbox": hostElements("Checkbox"),
      "@/components/ui/input": hostElements("Input"),
      "@/components/ui/select": hostElements("Select", "SelectContent", "SelectItem", "SelectTrigger", "SelectValue"),
      "@/lib/notify": { notify: { success: () => {}, error: () => {} } },
      "@/lib/utils": { cn: (...names: unknown[]) => names.filter(Boolean).join(" ") },
      "@/query/hooks/use-crud": { useCrudBulkPreview: () => preview.hook, useCrudBulkUpdate: () => commit.hook },
      "@/query/hooks/use-schemas": { useSchemas: () => ({ data: {} }) },
      "@/lib/crud/resolve-filters": resolveFilters,
      "@/lib/parsed-schema": { parsedSchema: schema },
      "lucide-react": anyHostElement,
      "react-dom": { createPortal: (node: unknown) => node },
      "./filter-bar": hostElements("FilterGroupEditor"),
    },
  );
  return { panel, preview, commit, reloads };
}

const contains = (element: Element, predicate: (child: Element) => boolean): boolean =>
  element.children.some((child) => typeof child !== "string" && (predicate(child) || contains(child, predicate)));

/** The button showing exactly `label`. */
export const button = (panel: Rendered, label: string) => panel.find((e) => e.type === "Button" && panel.text(e) === label, `"${label}" button`);
/** Every button showing exactly `label` (none, when it isn't shown). */
export const buttons = (panel: Rendered, label: string) => panel.findAll((e) => e.type === "Button" && panel.text(e) === label);

/** Adds Name to the update, as the "Add a field" menu does. */
export function addName(panel: Rendered): void {
  const add = panel.find((e) => e.type === "Select" && contains(e, (c) => c.type === "SelectTrigger" && c.props["aria-label"] === "Add a field"), "Add a field");
  add.props.onValueChange("name");
}

/** Replaces the update's own filter, as its filter editor does. */
export function changeFilter(panel: Rendered, filters: unknown): void {
  panel.find((e) => e.type === "FilterGroupEditor", "filter editor").props.onChange(filters);
}

/** Types `value` into Name's input. */
export function setName(panel: Rendered, value: string): void {
  panel.find((e) => e.type === "Input" && e.props["aria-label"] === "Name value", "Name input").props.onChange({ target: { value } });
}
