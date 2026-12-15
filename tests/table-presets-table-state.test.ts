/**
 * The tables' side of Saved Table Presets: a table's settings as its address holds them
 * (lib/presets/table-state.ts), for model tables and Database Views, and how the generated model
 * table and view page wire the preset bar, the column and page size controls, and the address.
 * The controls themselves are React components with no renderer in this repository's tests; the
 * rules they apply (checking, comparing and defaulting settings) are lib/presets code, run here and
 * in table-presets-contract.test.ts.
 */
import fs from "fs";
import path from "path";

import { generateComponents } from "../src/steps/generate-components";
import { generatePresets } from "../src/steps/generate-presets";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { prismaParser } from "../src/steps/prisma-parser";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";

afterAll(cleanupProjects);

const dir = generatedProject({ orm: "prisma" });
generateRestOfApi("rest", dir);
generatePresets("rest", dir);
generateComponents("Acaraje", "rest", dir);
const schema = prismaParser(path.join(dir, "prisma", "schema.prisma"));
const stubs = { "@/lib/parsed-schema": { parsedSchema: schema } };
const sources = loadGeneratedModule(dir, "lib/presets/sources.ts", stubs);
const state = loadGeneratedModule(dir, "lib/presets/table-state.ts", stubs);
const filterSchema = loadGeneratedModule(dir, "lib/crud/resolve-filters.ts", stubs).buildFilterSchema(schema);
const exportSchema = loadGeneratedModule(dir, "lib/export/columns.ts", stubs).buildExportSchema(schema);
const product = sources.modelPresetSource(filterSchema, exportSchema, "Product");
const view = sources.viewPresetSource({
  id: "main/ProductStock",
  schema: "main",
  name: "ProductStock",
  columns: [
    { name: "name", type: "TEXT", kind: "string" },
    { name: "stock, on hand", type: "INTEGER", kind: "number" },
  ],
});

const params = (query: string) => new URLSearchParams(query);
const shown = (columns: { key: string; visible: boolean }[]) => columns.filter((c) => c.visible).map((c) => c.key);
const component = (relative: string) => fs.readFileSync(path.join(dir, "components", relative), "utf-8");

describe("a table's address", () => {
  test("an address with nothing set opens the table with its usual settings", () => {
    const address = state.readTableAddress(params(""), product);
    expect(address).toEqual({ page: 1, settings: sources.defaultSettings(product), presetId: null });
    expect(state.tableAddressQuery(address, product)).toBe("page=1");
  });

  test("every setting and the applied preset survive a round trip, defaults left out", () => {
    const columns = state.arrangeColumns(["price", "name", "createdAt"], product);
    const address = {
      page: 3,
      settings: {
        search: "lamp",
        filters: { type: "group", combinator: "and", children: [{ field: "stock", operator: "lt", value: "5" }] },
        sortField: "price",
        sortOrder: "asc",
        columns,
        pageSize: 50,
      },
      presetId: "p-1",
    };
    const query = state.tableAddressQuery(address, product);
    expect(params(query).get("columns")).toBe('["price","name","createdAt"]');
    expect(params(query).get("pageSize")).toBe("50");
    expect(params(query).get("preset")).toBe("p-1");
    const read = state.readTableAddress(params(query), product);
    expect(read).toEqual(address);
    expect(sources.sameSettings(read.settings, address.settings)).toBe(true);
  });

  test("shown columns come first in their order; the rest stay available, hidden, in table order", () => {
    const columns = state.columnsFromParam('["stock","id"]', product);
    expect(shown(columns)).toEqual(["stock", "id"]);
    expect(columns.map((c: any) => c.key)).toEqual(["stock", "id", ...product.columns.map((c: any) => c.key).filter((k: string) => k !== "stock" && k !== "id")]);
  });

  test("unknown, repeated or malformed columns are ignored; nothing left means the default columns", () => {
    expect(shown(state.columnsFromParam('["legacy","name","name",3]', product))).toEqual(["name"]);
    for (const raw of ['["legacy"]', "[]", "not json", '{"name":true}', null]) {
      expect(state.columnsFromParam(raw, product)).toEqual(sources.defaultColumns(product));
    }
  });

  test("page sizes other than the offered ones open at the default, and a bad page at page 1", () => {
    expect(state.readTableAddress(params("pageSize=30&page=-2"), product)).toMatchObject({ page: 1, settings: { pageSize: 20 } });
    expect(state.readTableAddress(params("pageSize=100&page=abc"), product)).toMatchObject({ page: 1, settings: { pageSize: 100 } });
  });

  test("filters from before filter groups, unfinished conditions and broken JSON are read as the table shows them", () => {
    const flat = state.readTableAddress(params('filters=[{"field":"stock","operator":"lt","value":"5"}]'), product);
    expect(flat.settings.filters).toEqual({ type: "group", combinator: "and", children: [{ field: "stock", operator: "lt", value: "5" }] });
    const unfinished = { type: "group", combinator: "and", children: [{ field: "name", operator: "contains", value: "" }] };
    const query = state.tableAddressQuery({ page: 1, settings: { ...sources.defaultSettings(product), filters: unfinished }, presetId: null }, product);
    expect(state.readTableAddress(params(query), product).settings.filters).toEqual(unfinished);
    expect(state.readTableAddress(params("filters=%7Bbroken"), product).settings.filters.children).toEqual([]);
  });

  test("search longer than a preset can hold is cut to the limit", () => {
    expect(state.readTableAddress(params("search=" + "a".repeat(600)), product).settings.search).toHaveLength(500);
  });

  test("while the table's metadata loads, rows can be read and its columns parameter is kept", () => {
    const address = state.readTableAddress(params('page=2&columns=["price"]&search=x'), null);
    expect(address).toMatchObject({ page: 2, settings: { search: "x", columns: [] } });
    const query = state.tableAddressQuery({ ...address, page: 1 }, null, '["price"]');
    expect(params(query).get("columns")).toBe('["price"]');
    expect(params(query).get("search")).toBe("x");
  });

  test("a Database View's address uses its column names, whatever they contain", () => {
    const columns = state.arrangeColumns(["stock, on hand"], view);
    const query = state.tableAddressQuery({ page: 1, settings: { ...sources.defaultSettings(view), columns }, presetId: null }, view);
    const read = state.readTableAddress(params(query), view);
    expect(shown(read.settings.columns)).toEqual(["stock, on hand"]);
    expect(read.settings.columns.map((c: any) => c.key)).toEqual(["stock, on hand", "name"]);
    expect(state.isDefaultColumns(sources.defaultColumns(view), view)).toBe(true);
    expect(state.isDefaultColumns(columns, view)).toBe(false);
  });
});

describe("applying a preset to the table", () => {
  test("a preset that fits is applied as saved; changing the table afterwards marks it modified", () => {
    const saved = { ...sources.defaultSettings(product), sortField: "price", sortOrder: "asc", pageSize: 50 };
    const check = sources.checkPresetSettings(saved, product);
    expect(check.issues).toEqual([]);
    const applied = state.readTableAddress(params(state.tableAddressQuery({ page: 1, settings: check.settings, presetId: "p" }, product)), product);
    expect(sources.sameSettings(applied.settings, saved)).toBe(true);
    expect(sources.sameSettings({ ...applied.settings, pageSize: 100 }, saved)).toBe(false);
    expect(sources.sameSettings({ ...applied.settings, columns: state.arrangeColumns(["name"], product) }, saved)).toBe(false);
  });

  test("a preset showing a removed column needs review, and its corrected settings stay modified until updated", () => {
    const saved = { ...sources.defaultSettings(product), columns: [{ key: "legacyCode", visible: true }, ...sources.defaultColumns(product)] };
    const check = sources.checkPresetSettings(saved, product);
    expect(check.issues.map((issue: any) => issue.kind)).toEqual(["column"]);
    expect(sources.sameSettings(check.settings, saved)).toBe(false);
  });

  test("clearing goes back to the table's usual settings, with no preset in the address", () => {
    const query = state.tableAddressQuery({ page: 1, settings: sources.defaultSettings(product), presetId: null }, product);
    expect(query).toBe("page=1");
  });
});

describe("the generated tables", () => {
  test("the model table reads its settings from the address and renders the shown columns in order", () => {
    const calls = component("routes/crud/[model]/[[api-calls]].tsx");
    expect(calls).toContain("useTableSettings(presetSource");
    expect(calls).toContain("modelPresetSource(buildFilterSchema(schemaData), buildExportSchema(schemaData), model)");
    expect(calls).toContain("pageSize: settings.pageSize");
    expect(calls).not.toContain("pageSize: 20");
    expect(calls).toContain("visibleColumnKeys(settings.columns)");
  });

  test("the model table offers presets, columns and page sizes; applying clears the selected rows", () => {
    const table = component("routes/crud/[model]/index.tsx");
    for (const control of ["<PresetBar", "<ColumnsMenu", "<PageSizeSelect"]) expect(table).toContain(control);
    expect(table).toMatch(/onApply=\{\(next, id\) => \{\s*\/\/[^\n]*\n\s*setSelectedIds\(new Set\(\)\);\s*tableSettings\.apply\(next, id\);/);
    expect(table).toContain("tableSettings.change({ pageSize }, 1)");
    expect(table).toContain("tableSettings.change({ filters: next }, 1)");
  });

  test("the model table exports its current search, filters, sorting and shown columns in order", () => {
    const table = component("routes/crud/[model]/index.tsx");
    expect(table).toMatch(/list=\{\{\s*filters,\s*search: settings\.search,\s*sortField,\s*sortOrder,\s*columns: columns\.map\(\(column\) => column\.key\),?\s*\}\}/);
  });

  test("a Database View page offers the same controls over its verified columns", () => {
    const page = component("routes/views/view-rows.tsx");
    for (const control of ["<PresetBar", "<ColumnsMenu", "<PageSizeSelect"]) expect(page).toContain(control);
    expect(page).toContain("viewPresetSource(view)");
    expect(page).toContain("pageSize: settings.pageSize");
    expect(page).not.toContain("PAGE_SIZE = 20");
  });

  test("the preset bar applies only on selection, reviews presets that no longer fit, and keeps settings when its preset goes", () => {
    const bar = component("presets/preset-bar.tsx");
    expect(bar).toContain("checkPresetSettings(preset.settings, source)");
    expect(bar).toContain('confirmLabel="Apply corrected settings"');
    expect(bar).toMatch(/if \(settled && presetId && !active\) \{?\s*onAssociate\(null\);/);
    expect(bar).toMatch(/if \(preset\.id === presetId\) \{?\s*onAssociate\(null\);/);
    expect(bar).toContain("onApply(defaultSettings(source), null)");
    // Unavailable presets are reported; the bar never blocks the table.
    expect(bar).toContain("The table works as usual.");
  });
});
