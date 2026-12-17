/**
 * The Triggers and Audit Triggers pages of a generated panel: their sidebar entries, the two
 * pages, and their endpoints in both API layers, loaded from the panel's own files. Lists carry no
 * SQL; the detail endpoint does, and only with a session. Managed audit triggers are told apart
 * by their ownership marker, and an unavailable catalog is never shown as an empty one.
 */
import fs from "fs";
import path from "path";

import { ApiLayer } from "../src/shared/api-layer";
import { generateComponents } from "../src/steps/generate-components";
import { generateFrontEnd } from "../src/steps/generate-front-end";
import { generateQuery } from "../src/steps/generate-query";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { generateSchemaMetadata } from "../src/steps/generate-metadata";
import { generateTriggers } from "../src/steps/generate-triggers";
import { readGeneratedSchema } from "../src/update/generated-state";
import { writeParsedTriggersFile } from "../src/triggers/parsed-triggers";
import { cleanupProjects, generatedProject, read } from "./helpers/generated-project";
import { loadGeneratedModule, TRPCErrorStub, trpcInitStub } from "./helpers/generated-module";
import { auditDatabaseStub } from "./helpers/audit-triggers";
import { typeCheckPanel } from "./helpers/type-check";

jest.setTimeout(120000);
afterAll(cleanupProjects);

const managed: Triggers.Ownership = { managed: true, kind: "audit", version: 1, evidence: "definition" };

function trigger(name: string, overrides: Partial<Triggers.InstalledTrigger> = {}): Triggers.InstalledTrigger {
  return {
    id: `/User/${name}`,
    name,
    schema: null,
    table: "User",
    timing: "AFTER",
    events: ["INSERT"],
    level: "ROW",
    enabled: null,
    definition: `CREATE TRIGGER ${name} AFTER INSERT ON User BEGIN SELECT 1; END`,
    function: null,
    ownership: { managed: false },
    missing: [],
    ...overrides,
  };
}

const VERIFIED: Triggers.ParsedTriggers = {
  status: "verified",
  inspectedAt: "2026-12-07T10:00:00.000Z",
  catalog: {
    dialect: "sqlite",
    capabilities: ["SQLite has no disabled triggers."],
    unidentified: 1,
    triggers: [
      trigger("acaraje_audit_lookalike"),
      trigger("audit_user_insert", { ownership: managed }),
      trigger("opaque", { timing: null, events: [], definition: null, missing: ["timing", "events", "definition"] }),
      trigger("touch_product", { id: "/Product/touch_product", table: "Product", events: ["UPDATE"] }),
    ],
  },
};

function panel(api: ApiLayer, state: Triggers.ParsedTriggers = VERIFIED): string {
  const dir = generatedProject({ orm: "pure-sql", api });
  generateRestOfApi(api, dir);
  // lib/routines.ts, written by generateRestOfApi, reads the metadata step's lib/parsed-routines.ts.
  const generated = readGeneratedSchema(dir);
  if (!generated.ok) throw new Error(generated.message);
  generateSchemaMetadata(generated.schema, "pure-sql", dir);
  generateTriggers("Acaraje", "sqlite", "pure-sql", dir);
  writeParsedTriggersFile(state, dir);
  return dir;
}

const authorized = { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) };
const unauthorized = { requireAuthResponse: async () => ({ error: { status: 401, body: { error: "Unauthorized" } } }) };
const nextServer = {
  NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body }) },
};

function get(route: any, query: Record<string, string>) {
  return route.GET({ url: `http://localhost/api/triggers?${new URLSearchParams(query)}` });
}

function restRoutes(dir: string, auth: unknown = authorized) {
  const stubs = { "next/server": nextServer, "@/lib/auth/require-auth": auth };
  return {
    list: loadGeneratedModule(dir, "app/api/triggers/route.ts", stubs),
    detail: loadGeneratedModule(dir, "app/api/triggers/detail/route.ts", stubs),
  };
}

const names = (body: Triggers.TriggerList) => (body.status === "verified" ? body.triggers.map((t) => t.name) : body);

describe("REST endpoints", () => {
  test("each page lists its scope without any SQL", async () => {
    const { list } = restRoutes(panel("rest"));

    const general = await get(list, { scope: "general" });
    const audit = await get(list, { scope: "audit" });
    const byDefault = await get(list, {});

    expect(names(general.body)).toEqual(["acaraje_audit_lookalike", "opaque", "touch_product"]);
    expect(names(audit.body)).toEqual(["audit_user_insert"]);
    expect(byDefault.body).toEqual(general.body);
    expect(general.body).toMatchObject({ status: "verified", inspectedAt: "2026-12-07T10:00:00.000Z", dialect: "sqlite", unidentified: 1, capabilities: ["SQLite has no disabled triggers."] });
    expect(JSON.stringify([general.body, audit.body])).not.toContain("CREATE TRIGGER");
    expect(general.body.triggers[1]).toMatchObject({ name: "opaque", hasDefinition: false, functionName: null, missing: ["timing", "events", "definition"] });
    expect(general.body.triggers[0]).not.toHaveProperty("definition");
  });

  test("the detail endpoint returns one trigger's SQL", async () => {
    const { detail } = restRoutes(panel("rest"));

    expect(await get(detail, { id: "/User/audit_user_insert" })).toEqual({ status: 200, body: VERIFIED.status === "verified" && VERIFIED.catalog.triggers[1] });
    expect(await get(detail, { id: "/User/missing" })).toMatchObject({ status: 404 });
    expect(await get(detail, {})).toMatchObject({ status: 400 });
  });

  test("rejects an unknown scope", async () => {
    const { list } = restRoutes(panel("rest"));
    expect(await get(list, { scope: "everything" })).toMatchObject({ status: 400 });
  });

  test("direct requests without a session get nothing", async () => {
    const { list, detail } = restRoutes(panel("rest"), unauthorized);
    expect(await get(list, { scope: "general" })).toEqual({ status: 401, body: { error: "Unauthorized" } });
    expect(await get(detail, { id: "/User/audit_user_insert" })).toEqual({ status: 401, body: { error: "Unauthorized" } });
  });

  test("an unavailable catalog is reported as unavailable, not as an empty list", async () => {
    const { list, detail } = restRoutes(panel("rest", { status: "unavailable", reason: "Access denied" }));
    expect((await get(list, { scope: "audit" })).body).toEqual({ status: "unavailable", reason: "Access denied" });
    expect(await get(detail, { id: "/User/audit_user_insert" })).toMatchObject({ status: 404 });
  });
});

describe("tRPC router", () => {
  /** "@/server/trpc/init" offering only protectedProcedure, which keeps each input schema. */
  const procedureRecorder = {
    router: (procedures: unknown) => procedures,
    protectedProcedure: {
      input: (schema: any) => ({
        query: (handler: unknown) => ({ schema, handler }),
        mutation: (handler: unknown) => ({ schema, handler }),
      }),
      query: (handler: unknown) => ({ handler }),
    },
  };

  function router(dir: string) {
    return loadGeneratedModule(dir, "server/trpc/routers/triggers.ts", {
      "@/server/trpc/init": { ...trpcInitStub, ...procedureRecorder },
      "@trpc/server": { TRPCError: TRPCErrorStub },
      "@/lib/audit/database": auditDatabaseStub([]),
    }).triggersRouter;
  }

  test("lists by scope and returns one trigger's SQL through protected procedures", () => {
    const triggersRouter = router(panel("trpc"));

    expect(names(triggersRouter.list.handler({ input: { scope: "audit" } }))).toEqual(["audit_user_insert"]);
    expect(JSON.stringify(triggersRouter.list.handler({ input: { scope: "general" } }))).not.toContain("CREATE TRIGGER");
    expect(triggersRouter.list.schema.safeParse({ scope: "everything" }).success).toBe(false);
    expect(triggersRouter.detail.handler({ input: { id: "/Product/touch_product" } }).definition).toContain("CREATE TRIGGER touch_product");
    expect(() => triggersRouter.detail.handler({ input: { id: "/User/missing" } })).toThrow(expect.objectContaining({ code: "NOT_FOUND" }));
  });

  test("is registered on the app router", () => {
    const dir = panel("trpc");
    generateQuery("trpc", dir);
    expect(read(dir, "server", "trpc", "root.ts")).toContain("triggers: triggersRouter");
  });
});

describe("pages and navigation", () => {
  test.each(["rest", "trpc"] as const)("the %s panel groups Models, Relations and Triggers under Schema, and Audit Triggers under Data's Audit", (api) => {
    const dir = panel(api);
    generateComponents("Acaraje", api, dir);
    generateFrontEnd("Acaraje", dir);
    generateQuery(api, dir);

    const sidebar = read(dir, "components", "sidebar.tsx");
    const dataGroup = sidebar.slice(sidebar.indexOf(">DATA<"), sidebar.indexOf(">SCHEMA<"));
    const schemaGroup = sidebar.slice(sidebar.indexOf(">SCHEMA<"), sidebar.indexOf("</nav>"));
    expect(schemaGroup).toContain('acarajePath("/schemas")');
    expect(schemaGroup).toContain('acarajePath("/relations")');
    expect(schemaGroup).toContain('label="Triggers"');
    expect(schemaGroup).toContain('acarajePath("/triggers")');
    expect(schemaGroup).not.toContain("audit-triggers");
    // Audit Triggers sits in Data, under Audit, next to the Logs.
    const auditGroup = dataGroup.slice(dataGroup.indexOf('label="Audit"'));
    expect(auditGroup).toMatch(/<SubLink\s+href=\{auditTriggersHref\}\s+label="Triggers"/);
    expect(sidebar).toContain('const auditTriggersHref = acarajePath("/audit-triggers");');

    expect(read(dir, "app", "acaraje", "triggers", "page.tsx")).toContain('scope="general"');
    expect(read(dir, "app", "acaraje", "audit-triggers", "page.tsx")).toContain('scope="audit"');
    expect(fs.existsSync(path.join(dir, "components", "routes", "triggers", "index.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "query", "hooks", "use-triggers.ts"))).toBe(true);
  });

  test("the detail view is the only one that asks for SQL", () => {
    const dir = panel("rest");
    generateComponents("Acaraje", "rest", dir);
    generateQuery("rest", dir);
    expect(read(dir, "query", "hooks", "use-triggers.ts")).toContain("/api/triggers/detail?id=");
    expect(read(dir, "components", "routes", "triggers", "index.tsx")).not.toContain("definition");
    expect(read(dir, "components", "routes", "triggers", "detail.tsx")).toContain("useTriggerDetail");
  });
});

test.each(["rest", "trpc"] as const)("the %s endpoints type-check in the panel", (api) => {
  const dir = panel(api);
  expect(typeCheckPanel(dir)).toBe("");
});
