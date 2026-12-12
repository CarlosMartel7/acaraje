/**
 * The PostgreSQL catalog read against a real server, with a least-privilege panel role. Opt-in,
 * because it starts a throwaway PostgreSQL cluster from the local server binaries:
 *
 *   npm run test:postgres
 *
 * The binaries come from PG_BIN, else `pg_config --bindir`. The cluster lives in a temporary
 * folder and listens only on a Unix socket there; it is stopped and deleted afterwards.
 *
 * A superuser installs a table and four functions; the panel's role then runs Acaraje's catalog
 * queries exactly as scripts/acaraje-catalog.ts does. Checked: only routines in the panel
 * connection's search path that the role owns or may execute are collected, a definition is
 * collected only for a routine the role owns, the saved lib/parsed-routines.ts holds no other
 * definition, and the panel's detail endpoint serves the definition it may show and explains the
 * one it may not. Views follow the same rule: only ordinary views in the search path that the role
 * owns or may SELECT from are listed, each with its output columns and the relations it reads, and
 * a definition only for a view the role owns. A view's page reads its rows through that role, from
 * a pure-SQL panel (Kysely over pg) and a Prisma one ($queryRawUnsafe over pg), and a panel started
 * with next dev explains a dropped view or changed columns from the catalog.
 */
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import { CATALOG_QUERIES, QueryResults, normalizeCatalog } from "../../src/metadata/catalog";
import { verifiedSet } from "../../src/metadata/snapshot";
import { generateRestOfApi } from "../../src/steps/generate-rest-of-api";
import { sqlParser } from "../../src/steps/sql-parser";
import writeParsedRoutines from "../../templates/lib/parsed-routines";
import writeParsedViews from "../../templates/lib/parsed-views";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";

import { cleanupProjects, generatedProject } from "../helpers/generated-project";
import { loadGeneratedModule } from "../helpers/generated-module";

const ENABLED = process.env.npm_lifecycle_event === "test:postgres" || process.env.ACARAJE_POSTGRES_E2E === "1";
const PORT = "5544";

jest.setTimeout(120000);

function binDir(): string {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  return execFileSync("pg_config", ["--bindir"], { encoding: "utf-8" }).trim();
}

(ENABLED ? describe : describe.skip)("PostgreSQL catalog read with a least-privilege role", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-pg-"));
  const data = path.join(root, "data");
  const socket = path.join(root, "socket");
  let bin = "";
  let started = false;

  const psql = (user: string, sql: string) =>
    execFileSync(path.join(bin, "psql"), ["-h", socket, "-p", PORT, "-U", user, "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql], {
      encoding: "utf-8",
    });

  beforeAll(() => {
    bin = binDir();
    fs.mkdirSync(socket);
    execFileSync(path.join(bin, "initdb"), ["-D", data, "-U", "postgres", "-A", "trust", "--no-sync"], { stdio: "pipe" });
    execFileSync(
      path.join(bin, "pg_ctl"),
      ["-D", data, "-l", path.join(root, "server.log"), "-o", `-k ${socket} -c listen_addresses='' -p ${PORT}`, "-w", "start"],
      { stdio: "pipe" },
    );
    started = true;

    psql(
      "postgres",
      `CREATE ROLE panel LOGIN;
       CREATE SCHEMA other;
       GRANT USAGE ON SCHEMA other TO panel;
       CREATE TABLE public.orders (id integer PRIMARY KEY, total integer NOT NULL);
       GRANT SELECT ON public.orders TO panel;
       -- Owned by the superuser, executable by nobody else: neither listed nor read.
       CREATE FUNCTION public.owner_secret() RETURNS text LANGUAGE sql AS $$ SELECT 'api-key-123' $$;
       REVOKE EXECUTE ON FUNCTION public.owner_secret() FROM PUBLIC;
       -- Owned by the superuser, executable by everyone: listed, definition withheld.
       CREATE FUNCTION public.shared_total(amount integer) RETURNS integer LANGUAGE sql AS $$ SELECT amount * 2 $$;
       -- Outside the panel's search path: not collected.
       CREATE FUNCTION other.elsewhere() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;
       -- Owned by the panel's role: listed with its definition.
       CREATE FUNCTION public.panel_own(amount integer) RETURNS integer LANGUAGE sql AS $$ SELECT amount + 1 $$;
       ALTER FUNCTION public.panel_own(integer) OWNER TO panel;
       -- Owned by the superuser, readable by the panel: listed, definition withheld.
       CREATE VIEW public.big_orders AS SELECT id, total FROM public.orders WHERE total > 999001;
       GRANT SELECT ON public.big_orders TO panel;
       -- Owned by the panel's role: listed with its definition and what it reads.
       CREATE VIEW public.order_totals AS SELECT o.id, o.total * 2 AS doubled, b.id AS big_id
         FROM public.orders o LEFT JOIN public.big_orders b ON b.id = o.id;
       ALTER VIEW public.order_totals OWNER TO panel;
       -- Not readable by the panel: not listed.
       CREATE VIEW public.hidden_orders AS SELECT id FROM public.orders WHERE total = 424242;
       -- Outside the search path, and a materialized view: not listed.
       CREATE VIEW other.elsewhere_view AS SELECT 1 AS one;
       GRANT SELECT ON other.elsewhere_view TO panel;
       CREATE MATERIALIZED VIEW public.order_snapshot AS SELECT id FROM public.orders;
       GRANT SELECT ON public.order_snapshot TO panel;`,
    );
  });

  afterAll(() => {
    cleanupProjects();
    if (started) execFileSync(path.join(bin, "pg_ctl"), ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    fs.rmSync(root, { recursive: true, force: true });
  });

  // Each catalog query's rows, as the panel's role reads them (first candidate that succeeds).
  function readCatalog(): QueryResults {
    const results: QueryResults = {};
    for (const [name, query] of Object.entries(CATALOG_QUERIES.postgresql)) {
      let last = "";
      for (const sql of query.sql) {
        try {
          const json = psql("panel", `SELECT coalesce(json_agg(row_to_json(q)), '[]'::json) FROM (${sql}) q`);
          results[name] = { rows: JSON.parse(json) };
          break;
        } catch (error) {
          last = String((error as { stderr?: string }).stderr ?? error);
        }
      }
      results[name] ??= { error: last };
    }
    return results;
  }

  test("collects what the panel's role may see, saves no other definition, and serves it", () => {
    const normalized = normalizeCatalog("postgresql", readCatalog());
    if (!normalized.ok) throw new Error(normalized.error);
    const { catalog } = normalized;
    expect(catalog.searchPath).toEqual(["public"]);
    expect(catalog.tables.map((table) => `${table.schema}.${table.name}`)).toEqual(["public.orders"]);
    expect(catalog.routines!.map((routine) => [routine.signature, routine.definition !== null])).toEqual([
      ["panel_own(amount integer)", true],
      ["shared_total(amount integer)", false],
    ]);
    expect(catalog.unavailable).toEqual([
      expect.objectContaining({ section: "view-keys", kind: "unsupported" }),
      expect.objectContaining({ section: "routine-definitions", kind: "inaccessible" }),
      expect.objectContaining({ section: "view-definitions", kind: "inaccessible" }),
    ]);
    expect(catalog.views).toEqual([
      {
        id: "public/big_orders",
        schema: "public",
        name: "big_orders",
        columns: [
          { name: "id", type: "integer", nullable: null },
          { name: "total", type: "integer", nullable: null },
        ],
        definition: null,
        dependsOn: [{ schema: "public", name: "orders", kind: "table" }],
      },
      {
        id: "public/order_totals",
        schema: "public",
        name: "order_totals",
        columns: [
          { name: "id", type: "integer", nullable: null },
          { name: "doubled", type: "integer", nullable: null },
          { name: "big_id", type: "integer", nullable: null },
        ],
        definition: expect.stringContaining("o.total * 2"),
        dependsOn: [
          { schema: "public", name: "big_orders", kind: "view" },
          { schema: "public", name: "orders", kind: "table" },
        ],
      },
    ]);

    // The snapshot the panel saves, and its authorized detail endpoint.
    const schemaDir = fs.mkdtempSync(path.join(root, "schema-"));
    fs.writeFileSync(path.join(schemaDir, "schema.sql"), "CREATE TABLE orders (id integer PRIMARY KEY, total integer NOT NULL);");
    const schema = sqlParser(path.join(schemaDir, "schema.sql"), "PostgreSql");
    const set = verifiedSet({ orm: "pure-sql", schema, fullSchema: schema }, catalog);
    const panel = fs.mkdtempSync(path.join(root, "panel-"));
    generateRestOfApi("rest", panel);
    fs.writeFileSync(path.join(panel, "lib", "parsed-routines.ts"), writeParsedRoutines(set.routines).toString());
    const savedViews = writeParsedViews(set.views).toString();
    expect(savedViews).toContain("o.total * 2");
    for (const withheld of ["999001", "424242", "elsewhere_view", "order_snapshot"]) {
      expect({ withheld, saved: savedViews.includes(withheld) }).toEqual({ withheld, saved: false });
    }

    const saved = fs.readFileSync(path.join(panel, "lib", "parsed-routines.ts"), "utf-8");
    expect(saved).toContain("amount + 1");
    for (const withheld of ["api-key-123", "amount * 2", "elsewhere"]) expect({ withheld, saved: saved.includes(withheld) }).toEqual({ withheld, saved: false });

    const routines = loadGeneratedModule(panel, "lib/routines.ts");
    const [own, shared] = routines.routineList().routines;
    expect(routines.routineDetail(own.id).routine.definition).toContain("amount + 1");
    expect(routines.routineDetail(shared.id)).toMatchObject({
      routine: { definition: null },
      definitionUnavailable: { section: "routine-definitions", kind: "inaccessible" },
    });
    expect(set.schemaMetadata.tables[0]).toMatchObject({ name: "orders", status: "match" });
  });
  test("reads a view's rows through the panel's role, in pure-SQL and Prisma panels, and explains a failed read", async () => {
    psql(
      "postgres",
      `INSERT INTO public.orders VALUES (1, 30), (2, 10), (3, 20), (4, 10);
       CREATE VIEW public."Order Labels" AS SELECT id, 'Order #' || id AS "Label", total FROM public.orders;
       ALTER VIEW public."Order Labels" OWNER TO panel;`,
    );
    const pool = new Pool({ host: socket, port: Number(PORT), user: "panel", database: "postgres", max: 2 });
    const env = process.env as Record<string, string | undefined>;
    const previousEnv = env.NODE_ENV;
    const previousCwd = process.cwd();
    try {
      const normalized = normalizeCatalog("postgresql", readCatalog());
      if (!normalized.ok) throw new Error(normalized.error);
      const tables = "CREATE TABLE orders (id integer PRIMARY KEY, total integer NOT NULL);";
      const schemaDir = fs.mkdtempSync(path.join(root, "views-schema-"));
      fs.writeFileSync(path.join(schemaDir, "schema.sql"), tables);
      const schema = sqlParser(path.join(schemaDir, "schema.sql"), "PostgreSql");
      const set = verifiedSet({ orm: "pure-sql", schema, fullSchema: schema }, normalized.catalog);
      const id = "public/Order%20Labels";
      expect(set.views).toMatchObject({ status: "verified", views: expect.arrayContaining([expect.objectContaining({ id, name: "Order Labels" })]) });

      const prismaSchema = `datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n\nmodel orders {\n  id    Int @id\n  total Int\n}\n`;
      const panels = {
        "pure-sql": generatedProject({ orm: "pure-sql", provider: "postgresql", schema: tables }),
        prisma: generatedProject({ orm: "prisma", schema: prismaSchema }),
      };
      const db = new Kysely<any>({ dialect: new PostgresDialect({ pool }) });
      const queries: string[] = [];
      const prisma = {
        $queryRawUnsafe: async (query: string, ...params: unknown[]) => {
          queries.push(query);
          return (await pool.query(query, params)).rows;
        },
      };
      const reads: Record<string, (request: Views.RowsRequest) => Promise<any>> = {};
      for (const [orm, dir] of Object.entries(panels)) {
        generateRestOfApi("rest", dir);
        fs.writeFileSync(path.join(dir, "lib", "parsed-views.ts"), writeParsedViews(set.views).toString());
        const lib = loadGeneratedModule(dir, "lib/views/read.ts", { "@/lib/db": { db }, "@/lib/prisma": { prisma } });
        reads[orm] = (request) => lib.readViewRows(id, request);
      }

      for (const orm of ["pure-sql", "prisma"]) {
        const read = reads[orm];
        const page = await read({ pageSize: 2, page: 2, sortField: "total", sortOrder: "asc" });
        expect({ orm, page: page.data }).toMatchObject({
          orm,
          page: { total: 4, pageCount: 2, ordering: { columns: ["total", "id", "Label"], complete: true } },
        });
        // total 10, 10, 20, 30 with ties broken by id: page 2 holds ids 3 and 1.
        expect(page.data.records).toEqual([
          { id: 3, Label: "Order #3", total: 20 },
          { id: 1, Label: "Order #1", total: 30 },
        ]);
        // PostgreSQL text search ignores case (ILIKE).
        expect((await read({ search: "order #4" })).data.records).toEqual([{ id: 4, Label: "Order #4", total: 10 }]);
        const filters = { type: "group", combinator: "and", children: [{ field: "total", operator: "lte", value: "10" }] };
        expect((await read({ filters })).data.records.map((record: { id: number }) => record.id)).toEqual([2, 4]);
      }
      for (const query of queries) expect(query.trimStart()).toMatch(/^select\b/i);

      // As next dev runs it: from the panel's root, where acaraje.views.json is read on each request.
      env.NODE_ENV = "development";
      psql("postgres", `CREATE OR REPLACE VIEW public."Order Labels" AS SELECT id, 'Order #' || id AS "Label", total, total * 2 AS doubled FROM public.orders;`);
      for (const orm of ["pure-sql", "prisma"]) {
        // A column added at the end is still read; the page shows the verified columns only.
        process.chdir(panels[orm as keyof typeof panels]);
        expect(Object.keys((await reads[orm]({})).data.records[0])).toEqual(["id", "Label", "total"]);
      }
      psql("postgres", `DROP VIEW public."Order Labels"; CREATE VIEW public."Order Labels" AS SELECT id, total FROM public.orders; ALTER VIEW public."Order Labels" OWNER TO panel;`);
      for (const orm of ["pure-sql", "prisma"]) {
        process.chdir(panels[orm as keyof typeof panels]);
        expect((await reads[orm]({})).failure).toEqual({
          kind: "drift",
          message: "The columns of public.Order Labels changed since the panel last synchronized (now: id, total). Run `npx acaraje update-schema` to synchronize the panel's views.",
          synchronize: true,
        });
      }
      psql("postgres", `DROP VIEW public."Order Labels";`);
      for (const orm of ["pure-sql", "prisma"]) {
        process.chdir(panels[orm as keyof typeof panels]);
        expect((await reads[orm]({})).failure).toMatchObject({ kind: "drift", message: expect.stringContaining("is no longer in the database") });
      }

      // A table with the view's name and columns, readable by the panel, is refused rather than read,
      // deployed or not: it may hold rows the view never exposed.
      psql(
        "postgres",
        `CREATE TABLE public."Order Labels" AS SELECT id, 'Order #' || id AS "Label", total FROM public.orders;
         GRANT SELECT ON public."Order Labels" TO panel;`,
      );
      queries.length = 0;
      for (const mode of ["production", "development"]) {
        env.NODE_ENV = mode;
        for (const orm of ["pure-sql", "prisma"]) {
          process.chdir(panels[orm as keyof typeof panels]);
          expect({ mode, orm, result: await reads[orm]({}) }).toEqual({
            mode,
            orm,
            result: {
              ok: false,
              status: 500,
              error: "The view public.Order Labels is no longer a view in the database. Run `npx acaraje update-schema` to synchronize the panel's views.",
              failure: { kind: "drift", message: expect.stringContaining("is no longer a view"), synchronize: true },
            },
          });
        }
      }
      for (const query of queries) expect(query.trimStart()).toMatch(/^select\b/i);
    } finally {
      env.NODE_ENV = previousEnv;
      process.chdir(previousCwd);
      await pool.end();
      // The view, or the table that replaced it.
      psql(
        "postgres",
        `DO $$ BEGIN
           IF to_regclass('public."Order Labels"') IS NOT NULL THEN
             EXECUTE CASE (SELECT relkind FROM pg_catalog.pg_class WHERE oid = to_regclass('public."Order Labels"'))
               WHEN 'v' THEN 'DROP VIEW public."Order Labels"' ELSE 'DROP TABLE public."Order Labels"' END;
           END IF;
         END $$;
         DELETE FROM public.orders;`,
      );
    }
  });
});
