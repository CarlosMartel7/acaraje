/**
 * Functions & Procedures: a read-only list and detail of the routines the last catalog read
 * published. The list leaves definitions out, the detail serves one routine's, both are behind the
 * panel's login (proxy.ts for REST, protectedProcedure for tRPC), and only the server-side
 * lib/routines.ts imports lib/parsed-routines.ts, so definitions never reach a client bundle.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { normalizeCatalog } from "../src/metadata/catalog";
import { createFolderStructure } from "../src/steps/generate-folders";
import { generateComponents } from "../src/steps/generate-components";
import { generateFrontEnd } from "../src/steps/generate-front-end";
import { generateQuery } from "../src/steps/generate-query";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import writeParsedRoutines from "../templates/lib/parsed-routines";
import writeProxy from "../templates/config/proxy";
import { loadGeneratedModule } from "./helpers/generated-module";

const tmpDirs: string[] = [];
afterAll(() => tmpDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function panel(state: SchemaMetadata.RoutineSnapshot, api: "rest" | "trpc" = "rest"): string {
  const dir = tmp("acaraje-routines-");
  generateRestOfApi(api, dir);
  fs.writeFileSync(path.join(dir, "lib", "parsed-routines.ts"), writeParsedRoutines(state).toString());
  return dir;
}

const routinesLib = (dir: string) => loadGeneratedModule(dir, "lib/routines.ts");

// Two overloads of one function and a procedure, as the PostgreSQL catalog lists them.
const pg = normalizeCatalog("postgresql", {
  searchPath: { rows: [{ schemas: JSON.stringify(["public"]) }] },
  columns: { rows: [] },
  constraints: { rows: [] },
  indexes: { rows: [] },
  routines: {
    rows: [
      { schema_name: "public", routine_name: "total", kind: "f", identity_arguments: "integer", argument_names: ["order_id"], argument_modes: ["i"], argument_types: ["integer"], returns: "numeric", language: "sql", definition: "CREATE FUNCTION public.total(order_id integer) RETURNS numeric ..." },
      { schema_name: "public", routine_name: "total", kind: "f", identity_arguments: "integer, boolean", argument_names: ["order_id", "with_tax"], argument_modes: ["i", "i"], argument_types: ["integer", "boolean"], returns: "numeric", language: "plpgsql", definition: "CREATE FUNCTION public.total(order_id integer, with_tax boolean) ..." },
      { schema_name: "billing", routine_name: "close_month", kind: "p", identity_arguments: "", argument_names: [], argument_modes: [], argument_types: [], returns: null, language: "plpgsql", definition: "CREATE PROCEDURE billing.close_month() ..." },
    ],
  },
});

function verified(catalog: SchemaMetadata.Catalog): SchemaMetadata.RoutineSnapshot {
  return { status: "verified", verifiedAt: "2026-12-07T12:00:00.000Z", dialect: catalog.dialect, routines: catalog.routines, unavailable: catalog.unavailable };
}

describe("lib/routines.ts", () => {
  test("the PostgreSQL fixture normalizes with its routines", () => {
    expect(pg.ok && pg.catalog.routines?.length).toBe(3);
  });

  const state = pg.ok ? verified(pg.catalog) : ({ status: "unavailable", reason: "fixture" } as const);

  test("lists every overload apart, without definitions", () => {
    const list = routinesLib(panel(state)).routineList();
    expect(list).toMatchObject({ status: "verified", verifiedAt: "2026-12-07T12:00:00.000Z", dialect: "postgresql" });
    expect(list.routines.map((r: Routines.Summary) => [r.schema, r.signature, r.kind, r.hasDefinition])).toEqual([
      ["public", "total(integer)", "function", true],
      ["public", "total(integer, boolean)", "function", true],
      ["billing", "close_month()", "procedure", true],
    ]);
    expect(new Set(list.routines.map((r: Routines.Summary) => r.id)).size).toBe(3);
    expect(JSON.stringify(list)).not.toContain("CREATE FUNCTION");
    for (const routine of list.routines) expect(routine).not.toHaveProperty("definition");
  });

  test("serves one routine with its parameters, return, language and definition", () => {
    const lib = routinesLib(panel(state));
    const [, overload] = lib.routineList().routines;
    expect(lib.routineDetail(overload.id)).toEqual({
      routine: expect.objectContaining({
        signature: "total(integer, boolean)",
        parameters: [
          { name: "order_id", type: "integer", mode: "IN" },
          { name: "with_tax", type: "boolean", mode: "IN" },
        ],
        returns: "numeric",
        language: "plpgsql",
        definition: "CREATE FUNCTION public.total(order_id integer, with_tax boolean) ...",
      }),
      verifiedAt: "2026-12-07T12:00:00.000Z",
      dialect: "postgresql",
      definitionUnavailable: null,
    });
    expect(lib.routineDetail("public/nope()")).toBeNull();
  });

  test("tells a definition the user can't read from one that is absent", () => {
    const mysql = normalizeCatalog("mysql", {
      columns: { rows: [] },
      keys: { rows: [] },
      indexes: { rows: [] },
      checks: { rows: [] },
      routines: { rows: [{ schema_name: "shop", routine_name: "stock_of", specific_name: "stock_of", kind: "FUNCTION", returns: "int", language: "SQL", definition: null }] },
      parameters: { rows: [{ specific_name: "stock_of", kind: "FUNCTION", position: 1, parameter_name: "product_id", data_type: "int", mode: "IN" }] },
    });
    if (!mysql.ok) throw new Error(mysql.error);
    const lib = routinesLib(panel(verified(mysql.catalog)));
    const [routine] = lib.routineList().routines;
    expect(routine.hasDefinition).toBe(false);
    expect(lib.routineDetail(routine.id).definitionUnavailable).toMatchObject({ section: "routine-definitions", kind: "inaccessible" });
  });

  test("passes the unavailable and unsupported states through", () => {
    const unavailable = { status: "unavailable", reason: "The database catalog hasn't been read yet." } as const;
    expect(routinesLib(panel(unavailable)).routineList()).toEqual(unavailable);
    expect(routinesLib(panel(unavailable)).routineDetail("x")).toBeNull();

    const sqlite = verified({ dialect: "sqlite", tables: [], routines: null, views: null, unavailable: [{ section: "routines", kind: "unsupported", reason: "SQLite has no stored routines." }] });
    expect(routinesLib(panel(sqlite)).routineList()).toMatchObject({ routines: null, unavailable: [{ section: "routines", kind: "unsupported" }] });
  });
});

describe("the endpoints", () => {
  const state = pg.ok ? verified(pg.catalog) : ({ status: "unavailable", reason: "fixture" } as const);
  const next = { NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) } };

  test("REST: the list route serves summaries and the detail route one routine, or 404", async () => {
    const dir = panel(state);
    const list = await loadGeneratedModule(dir, "app/api/routines/route.ts", { "next/server": next }).GET();
    expect(list.body.routines).toHaveLength(3);
    const detail = loadGeneratedModule(dir, "app/api/routines/[id]/route.ts", { "next/server": next });
    const id = list.body.routines[2].id;
    const found = await detail.GET(new Request("http://x"), { params: Promise.resolve({ id: encodeURIComponent(id) }) });
    expect(found).toMatchObject({ status: 200, body: { routine: { name: "close_month", definition: expect.stringContaining("PROCEDURE") } } });
    const missing = await detail.GET(new Request("http://x"), { params: Promise.resolve({ id: "nope" }) });
    expect(missing).toMatchObject({ status: 404 });
  });

  test("REST: proxy.ts requires a session for /api/routines", () => {
    const proxy = writeProxy("Acaraje").toString();
    expect(proxy).toContain('pathname.startsWith("/api/") && !isAuthApi(pathname)');
    expect(proxy).toContain('"/api/:path*"');
  });

  test("tRPC: both procedures are protected and registered", () => {
    const dir = panel(state, "trpc");
    const router = fs.readFileSync(path.join(dir, "server", "trpc", "routers", "routines.ts"), "utf-8");
    expect(router.match(/protectedProcedure/g)?.length).toBeGreaterThanOrEqual(3); // import + list + get
    expect(router).not.toContain("publicProcedure");
    expect(router).toContain('code: "NOT_FOUND"');
  });
});

describe("definitions stay on the server", () => {
  for (const api of ["rest", "trpc"] as const) {
    test(`only lib/routines.ts imports lib/parsed-routines.ts (${api})`, () => {
      const dir = tmp("acaraje-routines-panel-");
      createFolderStructure("Acaraje", { models: [], enums: [], relations: [], datasource: null, generator: null, rawContent: "" }, api, dir);
      generateRestOfApi(api, dir);
      generateQuery(api, dir);
      generateComponents("Acaraje", api, dir);
      generateFrontEnd("Acaraje", dir);

      const importers: string[] = [];
      const walk = (folder: string) => {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          const file = path.join(folder, entry.name);
          if (entry.isDirectory()) walk(file);
          else if (/\.tsx?$/.test(entry.name) && fs.readFileSync(file, "utf-8").includes("parsed-routines")) importers.push(path.relative(dir, file));
        }
      };
      walk(dir);
      expect(importers).toEqual([path.join("lib", "routines.ts")]);

      expect(fs.existsSync(path.join(dir, "app", "acaraje", "routines", "page.tsx"))).toBe(true);
      expect(fs.readFileSync(path.join(dir, "components", "sidebar.tsx"), "utf-8")).toContain('acarajePath("/routines")');
      const hooks = fs.readFileSync(path.join(dir, "query", "hooks", "use-routines.ts"), "utf-8");
      expect(hooks).toContain("export function useRoutines()");
      expect(hooks).toContain("export function useRoutine(id: string | null)");
    });
  }
});

test("the page filters by schema and kind, searches names and signatures, and shows each unavailable state", () => {
  const dir = tmp("acaraje-routines-components-");
  generateComponents("Acaraje", "rest", dir);
  const calls = fs.readFileSync(path.join(dir, "components", "routes", "routines", "[[api-calls]].tsx"), "utf-8");
  expect(calls).toContain('schema === "all"');
  expect(calls).toContain('kind === "all"');
  expect(calls).toContain("routine.signature.toLowerCase().includes(q)");
  const index = fs.readFileSync(path.join(dir, "components", "routes", "routines", "index.tsx"), "utf-8");
  expect(index).toContain("Routines aren't available yet");
  expect(index).toContain("This database has no routines Acaraje can list");
  expect(index).toContain("Routines couldn't be read");
  expect(fs.readFileSync(path.join(dir, "components", "routes", "routines", "detail.tsx"), "utf-8")).toContain("The definition couldn't be read");
});
