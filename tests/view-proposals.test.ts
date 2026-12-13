/**
 * Reviewed view definition changes in a generated panel, loaded from its own files: parsing the one
 * CREATE VIEW statement a change is written as, the output columns the SQL names, the views that read
 * the changed one, the statements per dialect (nothing cascades), the local-development gate on the
 * server and the saved proposal the CLI uses: content-addressed and free of credentials.
 */
import { createHash } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { generateSchemaMetadata } from "../src/steps/generate-metadata";
import { generateTriggers } from "../src/steps/generate-triggers";
import { generateViews } from "../src/steps/generate-views";
import { readGeneratedSchema } from "../src/update/generated-state";
import writeParsedViews from "../templates/lib/parsed-views";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule, TRPCErrorStub, trpcInitStub } from "./helpers/generated-module";
import { typeCheckPanel } from "./helpers/type-check";

jest.setTimeout(120000);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  cleanupProjects();
});

/** A project holding only what the view manager's lib reads: lib/triggers/* and lib/views/proposal*. */
function managerDir(dialect: SchemaMetadata.Dialect = "postgresql"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-view-proposals-"));
  tmpDirs.push(dir);
  generateTriggers("Acaraje", dialect, "pure-sql", dir);
  generateViews("Acaraje", "rest", "pure-sql", dir);
  return dir;
}

let lib: any;
beforeAll(() => {
  lib = loadGeneratedModule(managerDir(), "lib/views/proposal.ts");
});

function view(schema: string | null, name: string, overrides: Partial<SchemaMetadata.View> = {}): SchemaMetadata.View {
  return {
    id: `${encodeURIComponent(schema ?? "")}/${encodeURIComponent(name)}`,
    schema,
    name,
    columns: [
      { name: "id", type: "integer", nullable: null },
      { name: "email", type: "text", nullable: null },
    ],
    definition: ' SELECT "User".id,\n    "User".email\n   FROM "User";',
    dependsOn: [{ schema, name: "User", kind: "table" }],
    settings: { options: [], definer: null, security: null, checkOption: null, algorithm: null, triggers: [], keptOnlyInPlace: [] },
    ...overrides,
  };
}

const target = { dialect: "postgresql" as const, database: "localhost:5432/app" };

function build(views: SchemaMetadata.View[], input: Views.ProposalInput, dialect: SchemaMetadata.Dialect = "postgresql", tables = [{ schema: "public", name: "User" }]) {
  return lib.buildViewProposal(input, { views, tables, dialect, verifiedAt: "2026-12-12T10:00:00.000Z", target: { ...target, dialect }, project: "acaraje" });
}

describe("parseCreateView", () => {
  test("reads the name, the column list and the query, as written", () => {
    expect(lib.parseCreateView('CREATE OR REPLACE VIEW public."Active" (id, mail) AS\n  SELECT id, email FROM "User" WHERE active', "postgresql")).toEqual({
      ok: true,
      view: { name: { schema: "public", name: "Active" }, columnList: ["id", "mail"], query: 'SELECT id, email FROM "User" WHERE active' },
    });
    // PostgreSQL folds unquoted names to lower case; MySQL keeps them.
    expect(lib.parseCreateView("CREATE VIEW Active AS SELECT 1 AS one", "postgresql").view.name).toEqual({ schema: null, name: "active" });
    expect(lib.parseCreateView("CREATE VIEW Active AS SELECT 1 AS one", "mysql").view.name).toEqual({ schema: null, name: "Active" });
  });

  test.each([
    ["CREATE MATERIALIZED VIEW m AS SELECT 1", "Materialized views"],
    ["CREATE TEMP VIEW t AS SELECT 1", "Temporary views"],
    ["CREATE RECURSIVE VIEW r (n) AS SELECT 1", "Recursive views"],
    ["CREATE ALGORITHM=MERGE VIEW v AS SELECT 1", "MySQL view options"],
    ["CREATE VIEW IF NOT EXISTS v AS SELECT 1", "IF NOT EXISTS"],
    ["CREATE TABLE v (id int)", "CREATE VIEW name"],
    ["CREATE VIEW v", "CREATE VIEW name"],
  ])("refuses %s", (sql, message) => {
    expect(lib.parseCreateView(sql, "mysql")).toEqual({ ok: false, error: expect.stringContaining(message) });
  });
});

describe("declaredColumns", () => {
  test.each([
    ['SELECT u.id, u."Email", lower(u.name) AS name, count(*) total FROM "User" u', ["id", "Email", "name", "total"]],
    ["WITH recent AS (SELECT id, at FROM orders WHERE at > now()) SELECT DISTINCT ON (id) id, at FROM recent", ["id", "at"]],
    ["SELECT CASE WHEN a THEN 1 ELSE 2 END AS kind, (SELECT max(x) FROM t) AS top FROM s", ["kind", "top"]],
  ])("names the columns of %s", (query, columns) => {
    expect(lib.declaredColumns(query, "postgresql")).toEqual({ ok: true, columns });
  });

  test.each([
    ["SELECT * FROM users", "SELECT *"],
    ["SELECT u.* FROM users u", "SELECT *"],
    ["SELECT id, lower(email) FROM users", "no alias"],
    ["SELECT id, a + b FROM users", "no alias"],
    ["VALUES (1, 2)", "isn't a SELECT"],
  ])("can't tell the columns of %s", (query, reason) => {
    expect(lib.declaredColumns(query, "postgresql")).toEqual({ ok: false, reason: expect.stringContaining(reason) });
  });
});

describe("viewDependents", () => {
  test("uses the catalog's dependencies, else the names in the other definitions, else reports them unknown", () => {
    const base = view(null, "Base", { dependsOn: null });
    const views = [
      base,
      view(null, "FromCatalog", { dependsOn: [{ schema: null, name: "Base", kind: "view" }] }),
      view(null, "Unrelated", { dependsOn: [{ schema: null, name: "User", kind: "table" }] }),
      view(null, "FromText", { dependsOn: null, definition: 'CREATE VIEW FromText AS SELECT id FROM "Base"' }),
      view(null, "Hidden", { dependsOn: null, definition: null }),
    ];
    expect(lib.viewDependents(base, views, "sqlite")).toEqual({
      dependents: [
        { schema: null, name: "FromCatalog", found: "catalog" },
        { schema: null, name: "FromText", found: "definition" },
      ],
      unknown: ["Hidden"],
    });
  });

  test("a mention inside a string or a comment isn't a dependency", () => {
    const base = view(null, "Base");
    const other = view(null, "Other", { dependsOn: null, definition: "CREATE VIEW Other AS SELECT 'Base' AS label -- Base\nFROM t" });
    expect(lib.viewDependents(base, [base, other], "sqlite").dependents).toEqual([]);
  });
});

describe("buildViewProposal", () => {
  test("creates a view with exactly the statement reviewed, and names its columns", () => {
    const result = build([], { operation: "create", sql: 'CREATE VIEW public.active_users AS SELECT id, email FROM "User" WHERE active;' });
    expect(result).toEqual({
      ok: true,
      proposal: {
        format: 1,
        id: "",
        kind: "view",
        project: "acaraje",
        target,
        operation: "create",
        view: { schema: "public", name: "active_users" },
        installed: null,
        proposed: { definition: 'CREATE VIEW "public"."active_users" AS\nSELECT id, email FROM "User" WHERE active', settings: null },
        columns: { installed: null, proposed: ["id", "email"], added: ["id", "email"], removed: [], undetermined: null },
        dependents: [],
        statements: ['CREATE VIEW "public"."active_users" AS\nSELECT id, email FROM "User" WHERE active'],
        notes: [expect.stringContaining("Column types are known once the view is created")],
      },
    });
  });

  test("refuses a new view named after an installed view or table, and more than one statement", () => {
    const installed = view("public", "active_users");
    expect(build([installed], { operation: "create", sql: "CREATE VIEW active_users AS SELECT 1 AS one" })).toEqual({
      ok: false,
      errors: [expect.stringContaining("already exists (public.active_users): edit it instead")],
    });
    expect(build([], { operation: "create", sql: 'CREATE VIEW "User" AS SELECT 1 AS one' })).toEqual({ ok: false, errors: [expect.stringContaining("A table named User already exists")] });
    expect(build([], { operation: "create", sql: "CREATE VIEW a AS SELECT 1 AS one; DROP TABLE users" })).toEqual({
      ok: false,
      errors: ["Write exactly one CREATE VIEW statement (found 2)."],
    });
  });

  test("refuses two output columns with one name", () => {
    expect(build([], { operation: "create", sql: "CREATE VIEW v AS SELECT a.id, b.id FROM a JOIN b ON a.x = b.x" })).toEqual({
      ok: false,
      errors: ["The view would have two columns named id."],
    });
  });

  describe("an edit", () => {
    const base = view("public", "base");
    const reader = view("public", "reader", { dependsOn: [{ schema: "public", name: "base", kind: "view" }] });

    test("of a view nothing reads drops and recreates it in one transaction, showing the column changes", () => {
      const result = build([base], { operation: "edit", id: base.id, sql: 'CREATE VIEW public.base AS SELECT id, name FROM "User"' });
      expect(result.ok).toBe(true);
      expect(result.proposal).toMatchObject({
        operation: "edit",
        view: { schema: "public", name: "base" },
        installed: { verifiedAt: "2026-12-12T10:00:00.000Z", definition: base.definition, columns: [{ name: "id", type: "integer" }, { name: "email", type: "text" }] },
        columns: { proposed: ["id", "name"], added: ["name"], removed: ["email"], undetermined: null },
        statements: ['DROP VIEW "public"."base"', 'CREATE VIEW "public"."base" AS\nSELECT id, name FROM "User"'],
      });
      expect(result.proposal.notes).toContain("The edit drops and recreates the view in one transaction.");
    });

    test("of a view another view reads replaces it in place on PostgreSQL, keeping the existing columns first", () => {
      const result = build([base, reader], { operation: "edit", id: base.id, sql: 'CREATE VIEW public.base AS SELECT id, email, name FROM "User"' });
      expect(result.ok).toBe(true);
      expect(result.proposal.statements).toEqual(['CREATE OR REPLACE VIEW "public"."base" AS\nSELECT id, email, name FROM "User"']);
      expect(result.proposal.dependents).toEqual([{ schema: "public", name: "reader", found: "catalog" }]);
    });

    test.each([
      ['CREATE VIEW public.base AS SELECT id FROM "User"', "removes or renames email, which public.reader may read"],
      ['CREATE VIEW public.base AS SELECT * FROM "User"', "the new columns can't be read from the SQL"],
      ['CREATE VIEW public.base AS SELECT email, id FROM "User"', "existing columns stay first, in order"],
    ])("that could break a view reading it is refused: %s", (sql, message) => {
      expect(build([base, reader], { operation: "edit", id: base.id, sql })).toEqual({ ok: false, errors: [expect.stringContaining(message)] });
    });

    test("keeps the view's name and needs its installed definition", () => {
      expect(build([base], { operation: "edit", id: base.id, sql: "CREATE VIEW public.renamed AS SELECT id, email FROM t" })).toEqual({
        ok: false,
        errors: ["An edit keeps the view's name. To rename it, drop it and create a new view."],
      });
      const hidden = view("public", "hidden", { definition: null });
      expect(build([hidden], { operation: "edit", id: hidden.id, sql: "CREATE VIEW public.hidden AS SELECT 1 AS id" })).toEqual({
        ok: false,
        errors: [expect.stringContaining("can't read this view's definition")],
      });
      expect(build([], { operation: "edit", id: "public/missing", sql: "CREATE VIEW missing AS SELECT 1 AS id" })).toEqual({
        ok: false,
        errors: [expect.stringContaining("isn't in the last verified catalog read")],
      });
    });

    test("on MySQL always replaces the view in place, stating its settings again", () => {
      const mysqlBase = view("app", "base", {
        definition: "select `app`.`User`.`id` AS `id`,`app`.`User`.`email` AS `email` from `app`.`User`",
        settings: { options: [], definer: "root@localhost", security: "DEFINER", checkOption: "NONE", algorithm: "UNDEFINED", triggers: [], keptOnlyInPlace: [] },
      });
      const result = build([mysqlBase], { operation: "edit", id: mysqlBase.id, sql: "CREATE VIEW base AS SELECT id, email FROM User WHERE active" }, "mysql");
      expect(result.proposal.statements).toEqual([
        "CREATE OR REPLACE ALGORITHM = UNDEFINED DEFINER = `root`@`localhost` SQL SECURITY DEFINER VIEW `app`.`base` AS\nSELECT id, email FROM User WHERE active",
      ]);
      // Without the settings MySQL reported, the edit would reset them: it is refused.
      const unknown = view("app", "base", { definition: mysqlBase.definition, settings: { ...mysqlBase.settings!, algorithm: null } });
      expect(build([unknown], { operation: "edit", id: unknown.id, sql: "CREATE VIEW base AS SELECT id FROM User" }, "mysql")).toEqual({
        ok: false,
        errors: [expect.stringContaining("ALGORITHM")],
      });
    });

    test("on SQLite finds the views that read it in their definitions", () => {
      const sqliteBase = view(null, "base", { dependsOn: null, definition: "CREATE VIEW base AS SELECT id, email FROM User" });
      const sqliteReader = view(null, "reader", { dependsOn: null, definition: "CREATE VIEW reader AS SELECT email FROM base" });
      const result = build([sqliteBase, sqliteReader], { operation: "edit", id: sqliteBase.id, sql: "CREATE VIEW base AS SELECT id, email, name FROM User" }, "sqlite");
      expect(result.ok).toBe(true);
      expect(result.proposal.statements).toEqual(['DROP VIEW "base"', 'CREATE VIEW "base" AS\nSELECT id, email, name FROM User']);
      expect(result.proposal.notes).toContain("Views that read this one were found by name in their definitions: reader.");
      expect(build([sqliteBase, sqliteReader], { operation: "edit", id: sqliteBase.id, sql: "CREATE VIEW base AS SELECT id FROM User" }, "sqlite").ok).toBe(false);
    });
  });

  describe("a drop", () => {
    test("of a view nothing reads drops it alone", () => {
      const base = view("public", "base");
      expect(build([base], { operation: "drop", id: base.id })).toMatchObject({
        ok: true,
        proposal: { operation: "drop", proposed: null, columns: { removed: ["id", "email"] }, statements: ['DROP VIEW "public"."base"'] },
      });
    });

    test("is refused while other views read it, or when it can't be told whether they do", () => {
      const base = view(null, "base", { dependsOn: null });
      const reader = view(null, "reader", { dependsOn: [{ schema: null, name: "base", kind: "view" }] });
      expect(build([base, reader], { operation: "drop", id: base.id })).toEqual({
        ok: false,
        errors: ["base is read by reader: drop or change those views first (nothing cascades)."],
      });
      const unreadable = view(null, "secret", { dependsOn: null, definition: null });
      expect(build([base, unreadable], { operation: "drop", id: base.id }, "mysql")).toEqual({
        ok: false,
        errors: [expect.stringContaining("Whether secret read base can't be told")],
      });
      // PostgreSQL refuses to drop a view other views read on its own, so the drop goes ahead with a note.
      expect(build([base, unreadable], { operation: "drop", id: base.id }, "postgresql").proposal.notes).toContain(
        "Whether secret read this view can't be told; PostgreSQL itself refuses to drop a view other views read.",
      );
    });
  });
});

test("installedViewSql starts an edit from the stored definition as one CREATE VIEW statement", () => {
  expect(lib.installedViewSql(view("public", "base"), "postgresql")).toBe('CREATE VIEW "public"."base" AS\nSELECT "User".id,\n    "User".email\n   FROM "User";');
  expect(lib.installedViewSql(view(null, "base", { definition: "CREATE VIEW base AS SELECT 1 AS one" }), "sqlite")).toBe("CREATE VIEW base AS SELECT 1 AS one");
  expect(lib.installedViewSql(view(null, "base", { definition: null }), "mysql")).toBeNull();
});

/** Runs `run` with these environment variables, restoring them once it (or its promise) settles. */
function withEnv<T>(env: Record<string, string | undefined>, run: () => T): T {
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const set = (values: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  set(env);
  let result: T;
  try {
    result = run();
  } catch (error) {
    set(previous);
    throw error;
  }
  if (result instanceof Promise) return result.finally(() => set(previous)) as T;
  set(previous);
  return result;
}

describe("the proposal store", () => {
  const DATABASE_URL = "postgresql://admin:s3cret@db.internal:5433/app?schema=public&sslmode=require";
  const base = view("public", "base");
  const reader = view("public", "reader", { dependsOn: [{ schema: "public", name: "base", kind: "view" }] });
  const state = { verifiedAt: "2026-12-12T10:00:00.000Z", dialect: "postgresql" as const, views: [base, reader] };
  const sources = (dir: string) => ({ state, tables: [{ schema: "public", name: "User" }], projectDir: dir });

  function store(dir: string) {
    return loadGeneratedModule(dir, "lib/views/proposal-store.ts", {
      "@/lib/views/catalog": { verifiedViews: () => null },
      "@/lib/parsed-schema": { schemaMetadata: { tables: [] } },
      // The real localPanel(): only a server started with next dev manages views.
      "@/lib/views/exposure": { localPanel: () => process.env.NODE_ENV === "development" },
    });
  }

  test("a deployed panel refuses before reviewing anything", () => {
    const dir = managerDir();
    const request = { input: { operation: "drop", id: base.id }, save: true };
    expect(withEnv({ NODE_ENV: "production", DATABASE_URL }, () => store(dir).prepareViewProposal(request, sources(dir)))).toEqual({
      ok: false,
      status: 403,
      errors: ["View definitions can only be read and changed in a panel started with next dev."],
    });
    expect(withEnv({ NODE_ENV: "production" }, () => store(dir).viewDefinition(base.id, sources(dir)))).toMatchObject({ ok: false, status: 403 });
    expect(fs.existsSync(path.join(dir, ".acaraje"))).toBe(false);
  });

  test("without a verified catalog read nothing can be reviewed", () => {
    const dir = managerDir();
    const request = { input: { operation: "create", sql: "CREATE VIEW v AS SELECT 1 AS one" }, save: false };
    expect(withEnv({ NODE_ENV: "development", DATABASE_URL }, () => store(dir).prepareViewProposal(request, { projectDir: dir }))).toEqual({
      ok: false,
      status: 409,
      errors: [expect.stringContaining("haven't been read from the database")],
    });
  });

  test("reviews without saving, then saves a content-addressed proposal without credentials for the CLI", () => {
    const dir = managerDir();
    const { prepareViewProposal, viewProposalRequestSchema } = store(dir);
    const request = viewProposalRequestSchema.parse({ input: { operation: "edit", id: base.id, sql: 'CREATE VIEW public.base AS SELECT id, email, name FROM "User"' } });
    expect(request.save).toBe(false);

    const reviewed = withEnv({ NODE_ENV: "development", DATABASE_URL }, () => prepareViewProposal(request, sources(dir)));
    expect(reviewed.ok).toBe(true);
    expect(reviewed.review.saved).toBeNull();
    expect(reviewed.review.proposal.target).toEqual({ dialect: "postgresql", database: "db.internal:5433/app?schema=public" });
    expect(fs.existsSync(path.join(dir, ".acaraje"))).toBe(false);

    const saved = withEnv({ NODE_ENV: "development", DATABASE_URL }, () => prepareViewProposal({ ...request, save: true, expectedId: reviewed.review.proposal.id }, sources(dir)));
    const { proposal } = saved.review;
    expect(proposal.id).toMatch(/^[0-9a-f]{16}$/);
    expect(proposal.id).toBe(reviewed.review.proposal.id);
    expect(saved.review.saved).toEqual({ file: `.acaraje/view-proposals/${proposal.id}.json`, command: `npx acaraje views prepare ${proposal.id}` });

    const text = fs.readFileSync(path.join(dir, ".acaraje", "view-proposals", `${proposal.id}.json`), "utf-8");
    expect(JSON.parse(text)).toEqual(proposal);
    expect(text).not.toContain("s3cret");
    expect(text).not.toContain("admin");
    const { viewProposalContent } = loadGeneratedModule(dir, "lib/views/proposal.ts");
    expect(createHash("sha256").update(viewProposalContent(proposal)).digest("hex").slice(0, 16)).toBe(proposal.id);
    expect(fs.readFileSync(path.join(dir, ".acaraje", "view-proposals", ".gitignore"), "utf-8")).toContain("*");
  });

  test("refuses to save a draft that does not match the reviewed proposal id", () => {
    const dir = managerDir();
    const { prepareViewProposal, viewProposalRequestSchema } = store(dir);
    const request = viewProposalRequestSchema.parse({
      input: { operation: "create", sql: "CREATE VIEW v AS SELECT 1 AS one" },
      save: true,
      expectedId: "0000000000000000",
    });
    const result = withEnv({ NODE_ENV: "development", DATABASE_URL }, () => prepareViewProposal(request, sources(dir)));
    expect(result).toMatchObject({ ok: false, status: 409, errors: [expect.stringContaining("Review the change again")] });
    expect(fs.existsSync(path.join(dir, ".acaraje"))).toBe(false);
  });

  test("a delayed review cannot restore Save after the draft changes", async () => {
    const dir = managerDir();
    const { ViewReviewGate } = loadGeneratedModule(dir, "lib/views/review-gate.ts");
    const gate = new ViewReviewGate();
    const oldInput = { operation: "create", sql: "CREATE VIEW v AS SELECT 1 AS one" };
    const attempt = gate.begin(oldInput);
    let finish!: (id: string) => void;
    const pending = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const accepted = pending.then((id) => gate.accept(attempt, id));

    gate.invalidate();
    finish("aaaaaaaaaaaaaaaa");
    await expect(accepted).resolves.toBe(false);
    expect(gate.saveRequest()).toBeNull();

    const currentInput = { operation: "create", sql: "CREATE VIEW v AS SELECT 2 AS two" };
    const current = gate.begin(currentInput);
    expect(gate.accept(current, "bbbbbbbbbbbbbbbb")).toBe(true);
    expect(gate.saveRequest()).toEqual({ input: currentInput, expectedId: "bbbbbbbbbbbbbbbb" });
  });

  test("a refused change is a 400 with its reasons, and nothing is saved", () => {
    const dir = managerDir();
    const request = { input: { operation: "drop", id: base.id }, save: true };
    expect(withEnv({ NODE_ENV: "development", DATABASE_URL }, () => store(dir).prepareViewProposal(request, sources(dir)))).toEqual({
      ok: false,
      status: 400,
      errors: ["public.base is read by public.reader: drop or change those views first (nothing cascades)."],
    });
    expect(fs.existsSync(path.join(dir, ".acaraje"))).toBe(false);
  });

  test("the request schema refuses unknown operations and empty SQL", () => {
    const { viewProposalRequestSchema } = store(managerDir());
    expect(viewProposalRequestSchema.safeParse({ input: { operation: "rename", id: "x" } }).success).toBe(false);
    expect(viewProposalRequestSchema.safeParse({ input: { operation: "create", sql: "" } }).success).toBe(false);
  });

  test("a local panel serves the installed definition an edit starts from, with the views that read it", () => {
    const dir = managerDir();
    expect(withEnv({ NODE_ENV: "development" }, () => store(dir).viewDefinition(base.id, sources(dir)))).toEqual({
      ok: true,
      definition: {
        id: base.id,
        schema: "public",
        name: "base",
        sql: 'CREATE VIEW "public"."base" AS\nSELECT "User".id,\n    "User".email\n   FROM "User";',
        dependents: [{ schema: "public", name: "reader", found: "catalog" }],
      },
    });
    expect(withEnv({ NODE_ENV: "development" }, () => store(dir).viewDefinition("public/missing", sources(dir)))).toMatchObject({ ok: false, status: 404 });
  });
});

describe("endpoints", () => {
  const authorized = { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) };
  const unauthorized = { requireAuthResponse: async () => ({ error: { status: 401, body: { error: "Unauthorized" } } }) };
  const nextServer = { NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body }) } };
  const DATABASE_URL = "file:./dev.db";
  // The view manager never queries the database: lib/views/catalog.ts only imports its client.
  const noDatabase = { "@/lib/db": { db: {} } };
  const base = view(null, "base", { dependsOn: null, definition: "CREATE VIEW base AS SELECT id, email FROM User" });
  const reader = view(null, "reader", { dependsOn: null, definition: "CREATE VIEW reader AS SELECT email FROM base" });

  /** A panel as init writes it, whose last catalog read verified the views base and reader (SQLite). */
  function panel(api: "rest" | "trpc"): string {
    const dir = generatedProject({ orm: "pure-sql", api });
    generateRestOfApi(api, dir);
    const generated = readGeneratedSchema(dir);
    if (!generated.ok) throw new Error(generated.message);
    generateSchemaMetadata(generated.schema, "pure-sql", dir);
    generateViews("Acaraje", api, "pure-sql", dir);
    const snapshot: SchemaMetadata.ViewSnapshot = { status: "verified", verifiedAt: "2026-12-12T10:00:00.000Z", dialect: "sqlite", views: [base, reader], unavailable: [] };
    fs.writeFileSync(path.join(dir, "lib", "parsed-views.ts"), writeParsedViews(snapshot).toString());
    return dir;
  }

  const restDir = () => panel("rest");
  const proposalRoute = (dir: string, auth: unknown) => loadGeneratedModule(dir, "app/api/views/proposal/route.ts", { "next/server": nextServer, "@/lib/auth/require-auth": auth, ...noDatabase });
  const definitionRoute = (dir: string, auth: unknown) => loadGeneratedModule(dir, "app/api/views/definition/route.ts", { "next/server": nextServer, "@/lib/auth/require-auth": auth, ...noDatabase });

  test("REST: refuses without a session, and in a deployed panel before reading the body", async () => {
    const dir = restDir();
    const json = jest.fn(async () => ({ input: { operation: "drop", id: reader.id } }));
    expect(await proposalRoute(dir, unauthorized).POST({ json })).toEqual({ status: 401, body: { error: "Unauthorized" } });
    const deployed = await withEnv({ NODE_ENV: "production" }, () => proposalRoute(dir, authorized).POST({ json }));
    expect(deployed.status).toBe(403);
    expect(json).not.toHaveBeenCalled();

    const definitionUrl = { url: "http://panel/api/views/definition?id=" + encodeURIComponent(base.id) };
    expect(await definitionRoute(dir, unauthorized).GET(definitionUrl)).toEqual({ status: 401, body: { error: "Unauthorized" } });
    expect(await withEnv({ NODE_ENV: "production" }, () => definitionRoute(dir, authorized).GET(definitionUrl))).toMatchObject({ status: 403 });
  });

  test("REST: a local panel reviews against the verified views, serves definitions and reports refusals", async () => {
    const dir = restDir();
    const post = (body: unknown) => withEnv({ NODE_ENV: "development", DATABASE_URL }, () => proposalRoute(dir, authorized).POST({ json: async () => body }));

    const ok = await post({ input: { operation: "drop", id: reader.id } });
    expect(ok.status).toBe(200);
    expect(ok.body.proposal).toMatchObject({ statements: ['DROP VIEW "reader"'], target: { dialect: "sqlite", database: "dev.db" } });
    expect(await post({ input: { operation: "drop", id: base.id } })).toEqual({
      status: 400,
      body: { error: "base is read by reader: drop or change those views first (nothing cascades).", errors: ["base is read by reader: drop or change those views first (nothing cascades)."] },
    });
    expect(await post({ nonsense: true })).toMatchObject({ status: 400 });

    const definition = await withEnv({ NODE_ENV: "development" }, () =>
      definitionRoute(dir, authorized).GET({ url: "http://panel/api/views/definition?id=" + encodeURIComponent(base.id) }),
    );
    expect(definition).toEqual({
      status: 200,
      body: { id: base.id, schema: null, name: "base", sql: base.definition, dependents: [{ schema: null, name: "reader", found: "definition" }] },
    });
  });

  test("tRPC: both procedures are protected and refuse in a deployed panel", async () => {
    const dir = panel("trpc");
    const { viewChangesRouter } = loadGeneratedModule(dir, "server/trpc/routers/view-changes.ts", {
      "@/server/trpc/init": {
        ...trpcInitStub,
        router: (procedures: unknown) => procedures,
        protectedProcedure: {
          input: (schema: any) => ({ query: (handler: unknown) => ({ schema, handler }), mutation: (handler: unknown) => ({ schema, handler }) }),
        },
      },
      "@trpc/server": { TRPCError: TRPCErrorStub },
      ...noDatabase,
    });
    const input = viewChangesRouter.propose.schema.parse({ input: { operation: "drop", id: reader.id } });
    expect(() => withEnv({ NODE_ENV: "production" }, () => viewChangesRouter.propose.handler({ input }))).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
    expect(() => withEnv({ NODE_ENV: "production" }, () => viewChangesRouter.definition.handler({ input: { id: base.id } }))).toThrow(
      expect.objectContaining({ code: "FORBIDDEN" }),
    );
    const review = withEnv({ NODE_ENV: "development", DATABASE_URL }, () => viewChangesRouter.propose.handler({ input }));
    expect(review.proposal.operation).toBe("drop");
    expect(() => withEnv({ NODE_ENV: "development" }, () => viewChangesRouter.definition.handler({ input: { id: "/missing" } }))).toThrow(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );
  });

  test.each(["rest", "trpc"] as const)("the %s view manager type-checks in a generated panel", (api) => {
    expect(typeCheckPanel(panel(api))).toBe("");
  });
});
