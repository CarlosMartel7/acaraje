/**
 * Saved Table Presets' contract (lib/presets/contract.ts) and source checks (lib/presets/sources.ts),
 * run from freshly generated panels: document and settings validation, page sizes, canonical
 * source and column keys for model tables and Database Views, and the review a preset needs when
 * its table changed (removed columns, filters and sorts its fields no longer support, renamed
 * sources). Also the page size bound every list endpoint shares (lib/crud/page-size.ts).
 */
import path from "path";

import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { generatePresets } from "../src/steps/generate-presets";
import { prismaParser } from "../src/steps/prisma-parser";
import { cleanupProjects, generatedProject, read } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

afterAll(cleanupProjects);

function presetModules() {
  const dir = generatedProject({ orm: "prisma" });
  generateRestOfApi("rest", dir);
  generatePresets("rest", dir);
  const schema = prismaParser(path.join(dir, "prisma", "schema.prisma"));
  const stubs = { "@/lib/parsed-schema": { parsedSchema: schema } };
  const contract = loadGeneratedModule(dir, "lib/presets/contract.ts", stubs);
  const sources = loadGeneratedModule(dir, "lib/presets/sources.ts", stubs);
  const filters = loadGeneratedModule(dir, "lib/crud/resolve-filters.ts", stubs);
  const columns = loadGeneratedModule(dir, "lib/export/columns.ts", stubs);
  const pageSize = loadGeneratedModule(dir, "lib/crud/page-size.ts", stubs);
  return { dir, schema, contract, sources, filters, columns, pageSize };
}

const m = presetModules();
const filterSchema = m.filters.buildFilterSchema(m.schema);
const exportSchema = m.columns.buildExportSchema(m.schema);
const product = m.sources.modelPresetSource(filterSchema, exportSchema, "Product");

const condition = (field: string, operator: string, value: string) => ({ field, operator, value });
const group = (...children: unknown[]) => ({ type: "group", combinator: "and", children });

function settings(overrides: Record<string, unknown> = {}) {
  return { ...m.sources.defaultSettings(product), ...overrides };
}

function preset(overrides: Record<string, unknown> = {}) {
  return {
    id: "p1",
    source: "model:Product",
    name: "Low stock",
    settings: settings({ filters: group(condition("stock", "lt", "5")) }),
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("page sizes", () => {
  test("the tables offer 20, 50 and 100 rows and start at 20", () => {
    expect(m.pageSize.PAGE_SIZE_OPTIONS).toEqual([20, 50, 100]);
    expect(m.pageSize.DEFAULT_PAGE_SIZE).toBe(20);
    expect(m.pageSize.pageSizeOptionOf("50")).toBe(50);
    expect(m.pageSize.pageSizeOptionOf("30")).toBe(20);
  });

  test("list requests take whole page sizes up to the largest option", () => {
    const { parseListPaging } = m.pageSize;
    expect(parseListPaging({})).toEqual({ ok: true, page: 1, pageSize: 20 });
    expect(parseListPaging({ page: "3", pageSize: "100" })).toEqual({ ok: true, page: 3, pageSize: 100 });
    for (const pageSize of ["101", "0", "-20", "2.5", "abc", "1e2"]) {
      expect(parseListPaging({ pageSize })).toEqual({ ok: false, error: "pageSize must be a whole number from 1 to 100" });
    }
    expect(parseListPaging({ page: "x" }).ok).toBe(false);
  });

  test("a model list endpoint refuses a page size it doesn't serve", async () => {
    const dir = generatedProject({ orm: "pure-sql" });
    const { db, close } = createSqliteKysely(read(dir, "database/schema.sql"));
    try {
      const route = loadGeneratedModule(dir, "app/api/crud/Category/route.ts", { "@/lib/db": { db }, "next/server": nextServerStub });
      const get = (query: string) => route.GET({ url: "http://panel/api/crud/Category?" + query });
      expect(await get("pageSize=500")).toEqual({ status: 400, body: { error: "pageSize must be a whole number from 1 to 100" } });
      expect(await get("page=0")).toMatchObject({ status: 400 });
      expect(await get("page=1&pageSize=50")).toMatchObject({ status: 200, body: { pageSize: 50, page: 1, records: [] } });
    } finally {
      close();
    }
  });
});

describe("the preset document", () => {
  test("an empty document is the current version with no presets", () => {
    expect(m.contract.emptyPresetDocument()).toEqual({ version: 1, presets: [] });
    expect(m.contract.parsePresetDocument({ version: 1, presets: [] })).toEqual({ ok: true, document: { version: 1, presets: [] } });
  });

  test("a valid document is read with normalized settings", () => {
    const raw = preset({
      settings: { ...settings(), filters: group(condition("name", "contains", ""), condition("stock", "lt", "5")), extra: true },
      notes: "ignored",
    });
    const parsed = m.contract.parsePresetDocument({ version: 1, presets: [raw] });
    expect(parsed.ok).toBe(true);
    // The unfinished condition and the unknown keys are dropped.
    expect(parsed.document.presets[0].settings.filters).toEqual(group(condition("stock", "lt", "5")));
    expect(parsed.document.presets[0]).not.toHaveProperty("notes");
    expect(parsed.document.presets[0].settings).not.toHaveProperty("extra");
  });

  test("another format version is reported as unsupported", () => {
    expect(m.contract.parsePresetDocument({ version: 2, presets: [] })).toMatchObject({ ok: false, problem: "unsupported-version" });
    expect(m.contract.parsePresetDocument({ presets: [] })).toMatchObject({ ok: false, problem: "unsupported-version" });
  });

  test.each([
    ["not an object", []],
    ["no preset list", { version: 1 }],
    ["a preset without a source", { version: 1, presets: [preset({ source: "Product" })] }],
    ["a blank name", { version: 1, presets: [preset({ name: "  " })] }],
    ["an unknown page size", { version: 1, presets: [preset({ settings: settings({ pageSize: 30 }) })] }],
    ["a column listed twice", { version: 1, presets: [preset({ settings: settings({ columns: [{ key: "id", visible: true }, { key: "id", visible: false }] }) })] }],
    ["a malformed filter", { version: 1, presets: [preset({ settings: settings({ filters: { type: "group", combinator: "xor", children: [] } }) })] }],
    ["an unknown operator", { version: 1, presets: [preset({ settings: settings({ filters: group(condition("stock", "between", "1")) }) })] }],
    ["a repeated id", { version: 1, presets: [preset(), preset({ name: "Other" })] }],
    ["two presets of one table with the same name", { version: 1, presets: [preset(), preset({ id: "p2", name: " low STOCK " })] }],
    ["invalid timestamps", { version: 1, presets: [preset({ createdAt: "yesterday" })] }],
  ])("a document with %s is invalid", (_label, raw) => {
    expect(m.contract.parsePresetDocument(raw)).toMatchObject({ ok: false, problem: "invalid" });
  });

  test("the same name may be used by presets of different tables", () => {
    const parsed = m.contract.parsePresetDocument({ version: 1, presets: [preset(), preset({ id: "p2", source: "model:Order" })] });
    expect(parsed.ok).toBe(true);
    expect(m.contract.presetNamed(parsed.document, "model:Product", "LOW stock")?.id).toBe("p1");
    expect(m.contract.presetNamed(parsed.document, "model:Product", "Low stock", "p1")).toBeNull();
  });

  test("names are trimmed and bounded", () => {
    expect(m.contract.parsePresetName("  Weekly  ")).toEqual({ ok: true, value: "Weekly" });
    expect(m.contract.parsePresetName("x".repeat(81)).ok).toBe(false);
    expect(m.contract.parsePresetName(42).ok).toBe(false);
  });
});

describe("sources", () => {
  test("a model's table uses its export columns as canonical keys, with their default visibility", () => {
    expect(product.key).toBe("model:Product");
    expect(product.columns.map((c: any) => c.key)).toEqual(["id", "name", "price", "stock", "status", "sellerId", "categoryId", "createdAt"]);
    expect(product.columns.every((c: any) => c.defaultVisible)).toBe(true);
    expect(m.sources.modelPresetSource(filterSchema, exportSchema, "product").key).toBe("model:Product");
    expect(m.sources.modelPresetSource(filterSchema, exportSchema, "Missing")).toBeNull();
  });

  test("a view's table uses its verified column names, all shown by default", () => {
    const view = {
      id: "public/sales",
      schema: "public",
      name: "sales",
      columns: [
        { name: "region", type: "text", kind: "string" },
        { name: "total", type: "numeric", kind: "number" },
        { name: "shape", type: "geometry", kind: null },
      ],
    };
    const source = m.sources.viewPresetSource(view);
    expect(source).toMatchObject({ key: "view:public/sales", kind: "view", label: "public.sales", searchable: true, filterModel: "public/sales" });
    expect(m.sources.defaultColumns(source)).toEqual([
      { key: "region", visible: true },
      { key: "total", visible: true },
      { key: "shape", visible: true },
    ]);
    const check = m.sources.checkPresetSettings(
      { ...m.sources.defaultSettings(source), filters: group(condition("total", "gt", "10")), sortField: "shape" },
      source,
    );
    // "shape" has no filter kind, so it can't order the rows.
    expect(check.issues).toEqual([{ kind: "sort", message: 'Sorting by "shape" is no longer possible; the default order is used.' }]);
  });

  test("a source key names its kind and its model or view", () => {
    expect(m.contract.parseSourceKey("view:public/a:b")).toEqual({ kind: "view", name: "public/a:b" });
    expect(m.contract.parseSourceKey("table:Product")).toBeNull();
  });
});

describe("checking a preset against its table", () => {
  test("a preset that fits applies as saved", () => {
    const saved = settings({
      search: "lamp",
      filters: group(condition("stock", "lt", "5"), { type: "relation", relation: "seller", mode: "some", where: group(condition("name", "contains", "an")) }),
      sortField: "price",
      sortOrder: "asc",
      columns: [...m.sources.defaultColumns(product)].reverse().map((c: any) => ({ ...c, visible: c.key !== "id" })),
      pageSize: 50,
    });
    const check = m.sources.checkPresetSettings(saved, product);
    expect(check.issues).toEqual([]);
    expect(m.sources.sameSettings(check.settings, saved)).toBe(true);
  });

  test("a removed column is reported and left out; a new column is added hidden", () => {
    const saved = settings({
      columns: [{ key: "legacyCode", visible: true }, ...m.sources.defaultColumns(product).filter((c: any) => c.key !== "createdAt")],
    });
    const check = m.sources.checkPresetSettings(saved, product);
    expect(check.issues).toEqual([{ kind: "column", message: 'The column "legacyCode" is no longer in Product.' }]);
    expect(check.settings.columns.map((c: any) => c.key)).not.toContain("legacyCode");
    expect(check.settings.columns[check.settings.columns.length - 1]).toEqual({ key: "createdAt", visible: false });
  });

  test("when no shown column is left, the default columns are proposed", () => {
    const check = m.sources.checkPresetSettings(settings({ columns: [{ key: "legacyCode", visible: true }] }), product);
    expect(check.issues.map((i: any) => i.kind)).toEqual(["column", "column"]);
    expect(m.sources.visibleColumnKeys(check.settings.columns)).toEqual(product.columns.map((c: any) => c.key));
  });

  test("incompatible filters are reported one by one and never dropped silently", () => {
    const saved = settings({
      filters: {
        type: "group",
        combinator: "or",
        children: [
          condition("stock", "lt", "5"),
          condition("legacyCode", "equals", "A"),
          condition("price", "contains", "9"),
          condition("stock", "gt", "many"),
          { type: "relation", relation: "warehouse", mode: "some" },
          { type: "relation", relation: "seller", mode: "some", where: group(condition("nickname", "equals", "x")) },
        ],
      },
    });
    const check = m.sources.checkPresetSettings(saved, product);
    expect(check.issues.map((i: any) => i.message)).toEqual([
      'The filter on "legacyCode" can no longer be applied: Field "legacyCode" of Product cannot be filtered.',
      'The filter on "price" can no longer be applied: Operator "contains" is not valid for field "price".',
      'The filter on "stock" can no longer be applied: Invalid number value: many (field "stock").',
      'The filter on the relation "warehouse" can no longer be applied: Product has no such relation.',
      'The filter on "nickname" can no longer be applied: Field "nickname" of User cannot be filtered.',
    ]);
    // The proposal keeps every filter that still applies, for the admin to review.
    expect(check.settings.filters).toEqual({
      type: "group",
      combinator: "or",
      children: [condition("stock", "lt", "5"), { type: "relation", relation: "seller", mode: "some" }],
    });
    // The saved settings are left as they were.
    expect(saved.filters.children).toHaveLength(6);
  });

  test("a sort field the table no longer has falls back to the default order, with an issue", () => {
    const check = m.sources.checkPresetSettings(settings({ sortField: "legacyCode", sortOrder: "asc" }), product);
    expect(check.issues).toEqual([{ kind: "sort", message: 'Sorting by "legacyCode" is no longer possible; the default order is used.' }]);
    expect(check.settings.sortField).toBe("");
  });

  test("a renamed source's presets stay under the old key and don't apply to the new one", () => {
    const document = m.contract.parsePresetDocument({ version: 1, presets: [preset({ source: "model:Item" })] }).document;
    const forProduct = document.presets.filter((p: any) => p.source === product.key);
    expect(forProduct).toEqual([]);
    expect(document.presets[0].source).toBe("model:Item");
  });

  test("settings are the same when only unfinished filters or an unused sort order differ", () => {
    const a = settings({ filters: group(condition("stock", "lt", "5")) });
    const b = settings({ filters: group(condition("stock", "lt", "5"), condition("name", "contains", "")), sortOrder: "asc" });
    expect(m.sources.sameSettings(a, b)).toBe(true);
    expect(m.sources.sameSettings(a, { ...a, pageSize: 100 })).toBe(false);
    expect(m.sources.sameSettings(a, { ...a, columns: [...a.columns].reverse() })).toBe(false);
  });

  test("the order of hidden columns changes nothing on screen, so it doesn't count", () => {
    const all = settings().columns;
    const a = settings({ columns: all.map((c: any, i: number) => ({ ...c, visible: i < 3 })) });
    const shown = a.columns.filter((c: any) => c.visible);
    const hidden = a.columns.filter((c: any) => !c.visible);
    expect(hidden.length).toBeGreaterThan(1);
    expect(m.sources.sameSettings(a, { ...a, columns: [...shown, ...[...hidden].reverse()] })).toBe(true);
    expect(m.sources.sameSettings(a, { ...a, columns: [...shown.slice(1), shown[0], ...hidden] })).toBe(false);
  });
});
