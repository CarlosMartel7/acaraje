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
 * a definition only for a view the role owns.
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
});
