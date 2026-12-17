/**
 * Reviewed general trigger changes in a generated panel, loaded from its own files: the proposal
 * builder per dialect (statements, conflicts, dependent functions), the local-development gate on
 * the server, and the saved proposal the CLI uses — reproducible, content-addressed and free of
 * credentials.
 */
import { execFileSync, spawnSync } from "child_process";
import { createHash } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

import { ApiLayer } from "../src/shared/api-layer";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { generateSchemaMetadata } from "../src/steps/generate-metadata";
import { generateTriggers } from "../src/steps/generate-triggers";
import { readGeneratedSchema } from "../src/update/generated-state";
import { writeParsedTriggersFile } from "../src/triggers/parsed-triggers";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule, TRPCErrorStub, trpcInitStub } from "./helpers/generated-module";
import { typeCheckPanel } from "./helpers/type-check";
import { auditDatabaseStub, writeAuditPanelLib } from "./helpers/audit-triggers";

jest.setTimeout(120000);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  cleanupProjects();
});

const managed: Triggers.Ownership = { managed: true, kind: "audit", version: 1, evidence: "function" };
const TOUCH_FN = "CREATE OR REPLACE FUNCTION public.touch()\n RETURNS trigger\n LANGUAGE plpgsql\nAS $function$ BEGIN NEW.at := now(); RETURN NEW; END; $function$";

function trigger(name: string, overrides: Partial<Triggers.InstalledTrigger> = {}): Triggers.InstalledTrigger {
  return {
    id: `public/User/${name}`,
    name,
    schema: "public",
    table: "User",
    timing: "BEFORE",
    events: ["UPDATE"],
    level: "ROW",
    enabled: true,
    definition: `CREATE TRIGGER ${name} BEFORE UPDATE ON public."User" FOR EACH ROW EXECUTE FUNCTION touch()`,
    function: { schema: "public", name: "touch", definition: TOUCH_FN },
    ownership: { managed: false },
    missing: [],
    ...overrides,
  };
}

function catalog(dialect: Triggers.Dialect, triggers: Triggers.InstalledTrigger[]): Triggers.ParsedTriggers {
  return { status: "verified", inspectedAt: "2026-12-07T10:00:00.000Z", catalog: { dialect, triggers, capabilities: [], unidentified: 0 } };
}

const PG = catalog("postgresql", [
  trigger("touch_user"),
  trigger("touch_user_again", { id: "public/User/touch_user_again" }),
  trigger("audit_user", { ownership: managed, function: { schema: "public", name: "audit_user", definition: "..." } }),
  trigger("solo", { function: { schema: "public", name: "solo_fn", definition: "CREATE FUNCTION public.solo_fn() ..." } }),
]);

/** A project holding the panel's lib/triggers/* and the audit modules they import. */
function project(state: Triggers.ParsedTriggers): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-trigger-proposals-"));
  tmpDirs.push(dir);
  const dialect = state.status === "verified" ? state.catalog.dialect : "sqlite";
  generateTriggers("Acaraje", dialect, "pure-sql", dir);
  writeAuditPanelLib(dir, dialect, "CREATE TABLE User (id INTEGER PRIMARY KEY, email TEXT);");
  writeParsedTriggersFile(state, dir);
  return dir;
}

/** The AuditLogs check never runs for general trigger changes. */
const auditDatabase = { "@/lib/audit/database": auditDatabaseStub([]) };

const target = { dialect: "postgresql" as const, database: "localhost:5432/app" };

function build(state: Triggers.ParsedTriggers, input: Triggers.ProposalInput) {
  const { buildProposal } = loadGeneratedModule(project(state), "lib/triggers/proposal.ts");
  return buildProposal(input, { state, target: { ...target, dialect: (state as any).catalog.dialect }, project: "acaraje" });
}

/** Runs \`run\` with these environment variables, restoring them once it (or its promise) settles. */
function withEnv<T>(env: Record<string, string | undefined>, run: () => T): T {
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const restore = () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  let result: T;
  try {
    result = run();
  } catch (error) {
    restore();
    throw error;
  }
  if (result instanceof Promise) return result.finally(restore) as T;
  restore();
  return result;
}

test("a MySQL edit is refused if recreating it could reorder its sibling", () => {
  const primary = trigger("stamp", { schema: "app", function: null });
  const sibling = trigger("checkpoint", { schema: "app", function: null });
  const result = build(catalog("mysql", [primary, sibling]), {
    operation: "edit",
    id: primary.id,
    sql: "CREATE TRIGGER stamp BEFORE UPDATE ON User FOR EACH ROW SET NEW.at = NOW()",
  });
  expect(result).toEqual({ ok: false, errors: [expect.stringContaining("could change MySQL trigger order")] });
});

describe("buildProposal on PostgreSQL", () => {
  test("creates a trigger with its function, naming the other triggers that share the function", () => {
    const result = build(PG, {
      operation: "create",
      sql: 'CREATE TRIGGER stamp BEFORE INSERT ON "User" FOR EACH ROW EXECUTE FUNCTION public.touch();',
      functionSql: TOUCH_FN + ";",
    });
    expect(result.ok).toBe(true);
    expect(result.proposal).toMatchObject({
      format: 1,
      project: "acaraje",
      target,
      operation: "create",
      trigger: { schema: null, table: "User", name: "stamp" },
      installed: null,
      proposed: { definition: 'CREATE TRIGGER stamp BEFORE INSERT ON "User" FOR EACH ROW EXECUTE FUNCTION public.touch()', functionDefinition: TOUCH_FN },
      statements: [TOUCH_FN, 'CREATE TRIGGER stamp BEFORE INSERT ON "User" FOR EACH ROW EXECUTE FUNCTION public.touch()'],
      dependencies: [{ kind: "function", schema: "public", name: "touch", action: "create-or-replace", usedBy: ["touch_user on User", "touch_user_again on User"] }],
    });
    expect(result.proposal.notes.join(" ")).toContain("also changes what touch_user on User, touch_user_again on User run");
  });

  test("edits by dropping and recreating, keeping the function it doesn't replace", () => {
    const sql = 'CREATE TRIGGER touch_user AFTER UPDATE ON public."User" FOR EACH ROW EXECUTE FUNCTION touch()';
    const result = build(PG, { operation: "edit", id: "public/User/touch_user", sql });
    expect(result.proposal.statements).toEqual(['DROP TRIGGER "touch_user" ON "public"."User"', sql]);
    expect(result.proposal.installed).toEqual({ inspectedAt: "2026-12-07T10:00:00.000Z", definition: trigger("touch_user").definition, functionDefinition: TOUCH_FN });
    expect(result.proposal.dependencies).toEqual([{ kind: "function", schema: "public", name: "touch", action: "keep", usedBy: ["touch_user_again on User"] }]);
  });

  test("removes a trigger, preserving its function unless asked and unshared", () => {
    expect(build(PG, { operation: "remove", id: "public/User/touch_user" }).proposal).toMatchObject({
      statements: ['DROP TRIGGER "touch_user" ON "public"."User"'],
      proposed: null,
      dependencies: [{ name: "touch", action: "keep" }],
    });
    expect(build(PG, { operation: "remove", id: "public/User/touch_user", dropFunction: true })).toEqual({
      ok: false,
      errors: ["The function touch is still used by touch_user_again on User, so it can't be dropped."],
    });
    expect(build(PG, { operation: "remove", id: "public/User/solo", dropFunction: true }).proposal).toMatchObject({
      statements: ['DROP TRIGGER "solo" ON "public"."User"', 'DROP FUNCTION "public"."solo_fn"()'],
      dependencies: [{ name: "solo_fn", action: "drop", usedBy: [] }],
    });
  });

  test.each([
    [{ operation: "create", sql: 'CREATE TRIGGER touch_user BEFORE UPDATE ON "User" FOR EACH ROW EXECUTE FUNCTION touch()' }, "already exists"],
    [{ operation: "create", sql: "CREATE TRIGGER a BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION f(); DROP TABLE t" }, "exactly one CREATE TRIGGER statement"],
    [{ operation: "create", sql: "DROP TABLE t" }, "isn't a CREATE TRIGGER statement"],
    [{ operation: "create", sql: "CREATE TRIGGER a BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION f()", functionSql: "CREATE FUNCTION g() RETURNS trigger AS $$ $$ LANGUAGE plpgsql" }, "but the function statement defines g"],
    [{ operation: "create", sql: "CREATE TRIGGER a BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION f()", functionSql: "CREATE FUNCTION f() RETURNS int AS $$ $$ LANGUAGE sql" }, "RETURNS trigger"],
    [{ operation: "create", sql: "CREATE TRIGGER a BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION f()", functionSql: "CREATE FUNCTION f() RETURNS trigger AS $$ -- acaraje:managed-trigger kind=audit version=1\n $$ LANGUAGE plpgsql" }, "reserved"],
    [{ operation: "edit", id: "public/User/touch_user", sql: 'CREATE TRIGGER renamed BEFORE UPDATE ON "User" FOR EACH ROW EXECUTE FUNCTION touch()' }, "keeps the trigger's name and table"],
    [{ operation: "edit", id: "public/User/audit_user", sql: 'CREATE TRIGGER audit_user BEFORE UPDATE ON "User" FOR EACH ROW EXECUTE FUNCTION touch()' }, "Audit Triggers page"],
    [{ operation: "remove", id: "public/User/gone" }, "isn't in the last verified catalog"],
  ] as [Triggers.ProposalInput, string][])("refuses %j", (input, message) => {
    const result = build(PG, input);
    expect(result.ok).toBe(false);
    expect(result.errors.join(" ")).toContain(message);
  });
});

describe("buildProposal on MySQL and SQLite", () => {
  test("MySQL edits drop by schema-qualified name and warn that DDL commits per statement", () => {
    const state = catalog("mysql", [trigger("touch", { id: "app/User/touch", schema: "app", function: null, definition: "CREATE TRIGGER `touch` ..." })]);
    const sql = "CREATE TRIGGER touch BEFORE UPDATE ON `User` FOR EACH ROW BEGIN SET NEW.at = NOW(); END";
    const result = build(state, { operation: "edit", id: "app/User/touch", sql });
    expect(result.proposal.statements).toEqual(["DROP TRIGGER `app`.`touch`", sql]);
    expect(result.proposal.notes.join(" ")).toContain("MySQL commits each statement on its own");
    expect(build(state, { operation: "create", sql, functionSql: "CREATE FUNCTION f() RETURNS trigger" }).errors.join(" ")).toContain("Only PostgreSQL");
  });

  test("SQLite names triggers per database, whatever the table", () => {
    const state = catalog("sqlite", [trigger("touch", { id: "/User/touch", schema: null, function: null })]);
    expect(build(state, { operation: "create", sql: "CREATE TRIGGER touch AFTER INSERT ON Product BEGIN SELECT 1; END" }).errors.join(" ")).toContain("already exists");
    expect(build(state, { operation: "remove", id: "/User/touch" }).proposal.statements).toEqual(['DROP TRIGGER "touch"']);
  });
});

describe("describeTarget", () => {
  test("describes the database without credentials", () => {
    const dir = project(PG);
    const { describeTarget } = loadGeneratedModule(dir, "lib/triggers/target.ts");
    expect(describeTarget("postgresql://admin:s3cret@db.internal/app?schema=sales&sslmode=require", "postgresql", dir)).toEqual({
      ok: true,
      target: { dialect: "postgresql", database: "db.internal:5432/app?schema=sales" },
    });
    expect(describeTarget("mysql://root:pw@localhost:3307/acaraje_dev", "mysql", dir).target.database).toBe("localhost:3307/acaraje_dev");
    expect(describeTarget("file:./dev.db", "sqlite", dir).target.database).toBe("dev.db");
    expect(describeTarget(undefined, "sqlite", dir)).toMatchObject({ ok: false });
  });
});

describe("prepareTriggerProposal", () => {
  const request = { input: { operation: "remove", id: "public/User/touch_user" }, save: false };
  const DATABASE_URL = "postgresql://admin:s3cret@localhost:5432/app";

  function store(dir: string) {
    return loadGeneratedModule(dir, "lib/triggers/proposal-store.ts", auditDatabase);
  }

  test("refuses outside local development", async () => {
    const dir = project(PG);
    const outcome = await withEnv({ NODE_ENV: "production", DATABASE_URL }, () => store(dir).prepareTriggerProposal(request, { projectDir: dir }));
    expect(outcome).toEqual({ ok: false, status: 403, errors: ["Trigger changes can only be prepared in local development (next dev)."] });
  });

  test("refuses to review against an unavailable catalog", async () => {
    const dir = project({ status: "unavailable", reason: "Access denied" });
    const outcome = await withEnv({ NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL }, () => store(dir).prepareTriggerProposal(request, { projectDir: dir }));
    expect(outcome).toMatchObject({ ok: false, status: 409 });
  });

  test("a review writes nothing; saving writes a reproducible, content-addressed proposal without credentials", async () => {
    const dir = project(PG);
    const { prepareTriggerProposal, proposalRequestSchema } = store(dir);
    const parsed = proposalRequestSchema.parse(request);

    const reviewed = await withEnv({ NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL }, () => prepareTriggerProposal(parsed, { projectDir: dir }));
    expect(reviewed.ok).toBe(true);
    expect(reviewed.review.saved).toBeNull();
    expect(fs.existsSync(path.join(dir, ".acaraje"))).toBe(false);

    const saved = await withEnv({ NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL }, () => prepareTriggerProposal({ ...parsed, save: true }, { projectDir: dir }));
    const again = await withEnv({ NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL }, () => prepareTriggerProposal({ ...parsed, save: true }, { projectDir: dir }));
    const { id } = saved.review.proposal;
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(again.review.proposal.id).toBe(id);
    expect(reviewed.review.proposal.id).toBe(id);
    expect(saved.review.saved).toEqual({ file: `.acaraje/trigger-proposals/${id}.json`, command: `npx acaraje triggers prepare ${id}` });

    const text = fs.readFileSync(path.join(dir, ".acaraje", "trigger-proposals", `${id}.json`), "utf-8");
    expect(text).not.toContain("s3cret");
    expect(text).not.toContain("admin:");
    const file = JSON.parse(text);
    expect(file).toEqual(saved.review.proposal);
    const { proposalContent } = loadGeneratedModule(dir, "lib/triggers/proposal.ts");
    expect(createHash("sha256").update(proposalContent(file)).digest("hex").slice(0, 16)).toBe(id);
  });

  test("saved proposals stay out of version control without touching the project's .gitignore", async () => {
    const dir = project(PG);
    execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules\n");
    const { prepareTriggerProposal, proposalRequestSchema } = store(dir);
    const saved = await withEnv({ NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL }, () => prepareTriggerProposal(proposalRequestSchema.parse({ ...request, save: true }), { projectDir: dir }));
    const file = saved.review.saved.file;

    const ignored = (target: string) => spawnSync("git", ["check-ignore", "-q", target], { cwd: dir }).status === 0;
    expect(ignored(file)).toBe(true);
    expect(ignored(".acaraje/trigger-proposals/.gitignore")).toBe(true);
    expect(fs.readFileSync(path.join(dir, ".gitignore"), "utf-8")).toBe("node_modules\n");
    expect(ignored("acaraje-design.json")).toBe(false);

    // A .gitignore of the developer's own in the folder is left as it is.
    const own = path.join(dir, ".acaraje", "trigger-proposals", ".gitignore");
    fs.writeFileSync(own, "# mine\n");
    await withEnv({ NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL }, () => prepareTriggerProposal(proposalRequestSchema.parse({ input: { operation: "remove", id: "public/User/touch_user_again" }, save: true }), { projectDir: dir }));
    expect(fs.readFileSync(own, "utf-8")).toBe("# mine\n");
  });

  test("rejects malformed requests", () => {
    const { proposalRequestSchema } = store(project(PG));
    expect(proposalRequestSchema.safeParse({ input: { operation: "drop-everything" } }).success).toBe(false);
    expect(proposalRequestSchema.safeParse({ input: { operation: "create", sql: "" } }).success).toBe(false);
  });
});

describe("endpoints", () => {
  const authorized = { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) };
  const unauthorized = { requireAuthResponse: async () => ({ error: { status: 401, body: { error: "Unauthorized" } } }) };
  const nextServer = { NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body }) } };

  function panel(api: ApiLayer): string {
    const dir = generatedProject({ orm: "pure-sql", api });
    generateRestOfApi(api, dir);
    // lib/routines.ts, written by generateRestOfApi, reads the metadata step's lib/parsed-routines.ts.
    const generated = readGeneratedSchema(dir);
    if (!generated.ok) throw new Error(generated.message);
    generateSchemaMetadata(generated.schema, "pure-sql", dir);
    generateTriggers("Acaraje", "postgresql", "pure-sql", dir);
    writeParsedTriggersFile(PG, dir);
    return dir;
  }

  function route(dir: string, auth: unknown) {
    return loadGeneratedModule(dir, "app/api/triggers/proposal/route.ts", { "next/server": nextServer, "@/lib/auth/require-auth": auth, ...auditDatabase });
  }

  test("REST: refuses without a session, and outside local development before reading the body", async () => {
    const dir = panel("rest");
    const json = jest.fn(async () => ({ input: { operation: "remove", id: "public/User/touch_user" } }));

    expect(await route(dir, unauthorized).POST({ json })).toEqual({ status: 401, body: { error: "Unauthorized" } });
    const production = await withEnv({ NODE_ENV: "production" }, () => route(dir, authorized).POST({ json }));
    expect(production.status).toBe(403);
    expect(json).not.toHaveBeenCalled();
  });

  test("REST: reviews in local development and reports refusals with their reasons", async () => {
    const dir = panel("rest");
    const post = (body: unknown) =>
      withEnv({ NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL: "postgresql://u:p@localhost/app" }, () => route(dir, authorized).POST({ json: async () => body }));

    const ok = await post({ input: { operation: "remove", id: "public/User/touch_user" } });
    expect(ok.status).toBe(200);
    expect(ok.body.proposal.statements).toEqual(['DROP TRIGGER "touch_user" ON "public"."User"']);
    expect(await post({ input: { operation: "remove", id: "public/User/gone" } })).toMatchObject({ status: 400 });
    expect(await post({ nonsense: true })).toMatchObject({ status: 400 });
  });

  test("tRPC: propose is protected and refuses outside local development", async () => {
    const dir = panel("trpc");
    const { triggersRouter } = loadGeneratedModule(dir, "server/trpc/routers/triggers.ts", {
      "@/server/trpc/init": {
        ...trpcInitStub,
        router: (procedures: unknown) => procedures,
        protectedProcedure: {
          input: (schema: any) => ({ query: (handler: unknown) => ({ schema, handler }), mutation: (handler: unknown) => ({ schema, handler }) }),
          query: (handler: unknown) => ({ handler }),
        },
      },
      "@trpc/server": { TRPCError: TRPCErrorStub },
      ...auditDatabase,
    });
    const input = triggersRouter.propose.schema.parse({ input: { operation: "remove", id: "public/User/touch_user" } });

    await expect(withEnv({ NODE_ENV: "production" }, () => triggersRouter.propose.handler({ input }))).rejects.toEqual(expect.objectContaining({ code: "FORBIDDEN" }));
    const review = await withEnv({ NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL: "postgresql://u:p@localhost/app" }, () => triggersRouter.propose.handler({ input }));
    expect(review.proposal.operation).toBe("remove");
  });

  test.each(["rest", "trpc"] as const)("the %s proposal code type-checks in the panel", (api) => {
    expect(typeCheckPanel(panel(api))).toBe("");
  });
});
