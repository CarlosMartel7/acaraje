/**
 * Audit Logs' context end to end: a generated pure-SQL panel (REST and tRPC) over a real SQLite
 * database with an AuditLogs table and capture triggers on Category. Every panel write reaches the
 * log with its action, the signed-in account and the panel as source; a write from outside the
 * panel keeps them unknown. Prisma panels pass the same context through lib/audit/context.ts's
 * Prisma flavour (tests/audit-context.test.ts).
 */
import fs from "fs";
import path from "path";

import writeTrpcInit from "../templates/trpc/server/init";

import { auditTableFromModel, auditTriggerSql } from "../src/audit/triggers";
import { auditLogSql } from "../src/shared/audit-log";
import { sqlParser } from "../src/steps/sql-parser";
import { ApiLayer } from "../src/shared/api-layer";
import { cleanupProjects, generatedProject, read } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub, TEST_ACTOR, TRPCErrorStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

afterAll(cleanupProjects);

// The panel's own server/trpc/init.ts runs (its session check and internalError are what tRPC
// callers get), over a "@trpc/server" whose procedures run their middleware, then their resolver
// with the validated input. `session.signedIn` decides what the panel's login check answers, for
// REST (requireAuthResponse) and tRPC (requireAuth) alike.
function panelServer(session: { signedIn: boolean }) {
  class AuthError extends Error {
    status = 401 as const;
  }
  const builder = (schema?: any, middleware: any[] = []): any => {
    const procedure = (fn: any) => ({
      call: async (input: any) => {
        const run = async (index: number, ctx: any): Promise<any> =>
          index < middleware.length
            ? middleware[index]({ ctx, next: (opts?: any) => run(index + 1, opts?.ctx ?? ctx) })
            : fn({ input: schema ? schema.parse(input) : input, ctx });
        return run(0, {});
      },
    });
    return {
      input: (next: any) => builder(next, middleware),
      use: (fn: any) => builder(schema, [...middleware, fn]),
      query: procedure,
      mutation: procedure,
    };
  };
  return {
    "@trpc/server": { TRPCError: TRPCErrorStub, initTRPC: { context: () => ({ create: () => ({ router: (procedures: any) => procedures, procedure: builder() }) }) } },
    "@/lib/auth/require-auth": {
      AuthError,
      requireAuth: async () => {
        if (!session.signedIn) throw new AuthError("Unauthorized");
        return { username: TEST_ACTOR };
      },
      requireAuthResponse: async () =>
        session.signedIn ? { session: { username: TEST_ACTOR } } : { error: nextServerStub.NextResponse.json({ error: "Unauthorized" }, { status: 401 }) },
    },
  };
}

function openPanel(api: ApiLayer) {
  const dir = generatedProject({ orm: "pure-sql", api });
  if (api === "trpc") {
    fs.mkdirSync(path.join(dir, "server", "trpc"), { recursive: true });
    fs.writeFileSync(path.join(dir, "server", "trpc", "init.ts"), writeTrpcInit().toString());
  }
  const schema = sqlParser(path.join(dir, "database", "schema.sql"), "Sqlite");
  const category = schema.models.find((model) => model.name === "Category")!;
  const table = auditTableFromModel(category, schema.models.map((model) => model.name));
  const triggers = auditTriggerSql("sqlite", table, { operations: ["INSERT", "UPDATE", "DELETE"], fields: ["id", "name"], mode: "Detailed", summaryKeys: false });
  const { db } = createSqliteKysely(`${read(dir, "database/schema.sql")}\n${auditLogSql("sqlite")};\n${triggers.create.join(";\n")};`);

  const session = { signedIn: true };
  const stubs = { "@/lib/db": { db }, "next/server": nextServerStub, ...panelServer(session) };
  const { recordVersion } = loadGeneratedModule(dir, "lib/crud/duplication.ts");
  const router = api === "trpc" ? loadGeneratedModule(dir, "server/trpc/routers/crud/index.ts", stubs).crudRouter : null;
  const index = () => loadGeneratedModule(dir, "app/api/crud/Category/route.ts", stubs);
  const byId = () => loadGeneratedModule(dir, "app/api/crud/Category/[id]/route.ts", stubs);
  const params = (id: unknown) => ({ params: Promise.resolve({ id: String(id) }) });
  const json = (body: unknown) => ({ json: async () => body });
  const model = "Category";

  const auditRouter = api === "trpc" ? loadGeneratedModule(dir, "server/trpc/routers/audit.ts", stubs).auditRouter : null;
  // An audit read as { status, body }: REST's response, or tRPC's result or error.
  const auditRead = async (procedure: "list" | "event", input: Record<string, unknown>): Promise<{ status: number; body: any }> => {
    if (auditRouter) {
      try {
        return { status: 200, body: await auditRouter[procedure].call(input) };
      } catch (err: any) {
        return { status: ({ UNAUTHORIZED: 401, NOT_FOUND: 404, BAD_REQUEST: 400 } as Record<string, number>)[err.code] ?? (err.issues ? 400 : 500), body: { error: err.message } };
      }
    }
    const { id, ...query } = input;
    const url = "http://panel.test/api/audit" + (procedure === "event" ? "/" + id : "") + "?" + new URLSearchParams(query as Record<string, string>);
    const route = loadGeneratedModule(dir, procedure === "list" ? "app/api/audit/route.ts" : "app/api/audit/[id]/route.ts", stubs);
    return procedure === "list" ? route.GET({ url }) : route.GET({ url }, params(id));
  };

  return {
    db,
    session,
    auditRead,
    create: (data: Record<string, unknown>) => (router ? router.create.call({ model, data }) : index().POST(json(data))),
    update: (id: number, data: Record<string, unknown>) => (router ? router.update.call({ model, id: String(id), data }) : byId().PUT(json(data), params(id))),
    duplicate: async (id: number, values: Record<string, unknown>) => {
      const source = await db.selectFrom("Category").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
      const body = { copies: 1, sourceVersion: recordVersion(source), values };
      return router ? router.duplicate.call({ model, id: String(id), ...body }) : byId().POST(json(body), params(id));
    },
    remove: (id: number) => (router ? router.delete.call({ model, id: String(id) }) : byId().DELETE({}, params(id))),
    removeMany: (ids: number[]) => (router ? router.deleteMany.call({ model, ids: ids.map(String) }) : index().DELETE(json({ ids }))),
    // REST answers with a response; tRPC throws a TRPCError: both become { status, error }.
    removeManyResult: async (ids: number[]): Promise<{ status: number; error?: string }> => {
      if (!router) {
        const res = await index().DELETE(json({ ids }));
        return { status: res.status, error: res.body?.error };
      }
      try {
        await router.deleteMany.call({ model, ids: ids.map(String) });
        return { status: 200 };
      } catch (err: any) {
        return { status: err.code === "PAYLOAD_TOO_LARGE" ? 413 : 500, error: err.message };
      }
    },
    events: () =>
      db
        .selectFrom("AuditLogs")
        .select(["operation", "action", "actor", "source", "affectedCount"])
        .orderBy("id")
        .execute(),
    importBatch: (requestId: string, work: (trx: any) => Promise<unknown>, audit?: unknown) =>
      loadGeneratedModule(dir, "lib/import/ledger.ts", stubs).runImportBatch(requestId, model, work, audit),
    names: async () => (await db.selectFrom("Category").select("name").orderBy("id").execute()).map((row: any) => row.name),
  };
}

describe.each(["rest", "trpc"] as ApiLayer[])("a %s panel", (api) => {
  test("records each write with its action, the signed-in account and the panel as source", async () => {
    const panel = openPanel(api);
    await panel.create({ name: "Lighting" });
    await panel.update(1, { name: "Lamps" });
    await panel.duplicate(1, { name: "Lamps (copy)" });
    await panel.create({ name: "Rugs" });
    await panel.remove(1);
    await panel.removeMany([2, 3]);
    expect(await panel.names()).toEqual([]);

    const by = (operation: string, action: string, affectedCount = 1) => ({ operation, action, actor: TEST_ACTOR, source: "panel", affectedCount });
    expect(await panel.events()).toEqual([
      by("INSERT", "Create"),
      by("UPDATE", "Update"),
      by("INSERT", "Duplicate"),
      by("INSERT", "Create"),
      by("DELETE", "Delete"),
      // The bulk delete of two records is one event.
      by("DELETE", "Delete", 2),
    ]);
  });

  test("a change made outside the panel, between panel writes, has no action, actor or source", async () => {
    const panel = openPanel(api);
    await panel.create({ name: "Lighting" });
    await panel.db.insertInto("Category").values({ name: "Seeded" }).execute();
    await panel.update(1, { name: "Lamps" });
    expect((await panel.events()).map((event: any) => [event.action, event.actor, event.source])).toEqual([
      ["Create", TEST_ACTOR, "panel"],
      [null, null, null],
      ["Update", TEST_ACTOR, "panel"],
    ]);
  });

  test("an import batch is recorded as Import by the account that committed it, and its replay adds nothing", async () => {
    const panel = openPanel(api);
    const audit = { action: "Import", actor: TEST_ACTOR };
    // Like commitImport, the batch's work returns a JSON result the ledger keeps for replays.
    const work = async (trx: any) => {
      await trx.insertInto("Category").values([{ name: "Lighting" }, { name: "Rugs" }]).execute();
      return { inserted: 2 };
    };
    await panel.importBatch("import-batch-0001", work, audit);
    await panel.importBatch("import-batch-0001", work, audit);
    expect(await panel.names()).toEqual(["Lighting", "Rugs"]);
    expect(await panel.events()).toEqual([{ operation: "INSERT", action: "Import", actor: TEST_ACTOR, source: "panel", affectedCount: 2 }]);
  });

  test("a bulk delete too large to record is refused with guidance, and nothing is deleted", async () => {
    const panel = openPanel(api);
    // About 330 audited bytes a record: deleting 16,000 at once passes the 4 MiB limit.
    for (let start = 0; start < 16_000; start += 500) {
      await panel.db
        .insertInto("Category")
        .values(Array.from({ length: 500 }, (_, i) => ({ name: `${start + i}`.padEnd(250, "x") })))
        .execute();
    }
    const ids = Array.from({ length: 16_000 }, (_, i) => i + 1);
    const result = await panel.removeManyResult(ids);
    expect(result.status).toBe(413);
    expect(result.error).toMatch(/Nothing was changed: make it again in smaller batches/);
    expect((await panel.names()).length).toBe(16_000);

    expect((await panel.removeManyResult(ids.slice(0, 4_000))).status).toBe(200);
    expect((await panel.names()).length).toBe(12_000);
  }, 60_000);

  test("the audit log lists, filters and opens events through the panel's API, and only for a signed-in session", async () => {
    const panel = openPanel(api);
    await panel.create({ name: "Lighting" });
    await panel.create({ name: "Rugs" });
    await panel.removeMany([1, 2]);

    const all = await panel.auditRead("list", {});
    expect(all.status).toBe(200);
    expect(all.body.setup).toEqual({ state: "ready" });
    expect(all.body.events.map((event: any) => [event.operation, event.action, event.affectedCount])).toEqual([
      ["DELETE", "Delete", 2],
      ["INSERT", "Create", 1],
      ["INSERT", "Create", 1],
    ]);
    // Through REST the query string arrives as text; both layers read it the same way.
    const page = await panel.auditRead("list", { operation: "INSERT", limit: "1" });
    // Ids skip the rows a panel transaction uses while it runs (its context marker, pending rows).
    const newestInsert = all.body.events[1].id;
    expect(page.body.events.map((event: any) => event.id)).toEqual([newestInsert]);
    expect(page.body.nextCursor).toBe(newestInsert);
    const next = await panel.auditRead("list", { operation: "INSERT", limit: "1", cursor: String(newestInsert) });
    expect(next.body).toMatchObject({ events: [{ id: all.body.events[2].id }], nextCursor: null });
    expect((await panel.auditRead("list", { record: "1" })).body.events.map((event: any) => event.operation)).toEqual(["DELETE", "INSERT"]);

    const deleted = all.body.events[0];
    const opened = await panel.auditRead("event", { id: deleted.id, limit: "1", offset: "1" });
    expect(opened.status).toBe(200);
    expect(opened.body.event.records).toEqual({ total: 2, offset: 1, items: [{ key: { id: "2" }, before: { id: 2, name: "Rugs" } }] });
    expect((await panel.auditRead("event", { id: 999 })).status).toBe(404);
    expect((await panel.auditRead("list", { operation: "TRUNCATE" })).status).toBe(400);

    panel.session.signedIn = false;
    expect((await panel.auditRead("list", {})).status).toBe(401);
    expect((await panel.auditRead("event", { id: deleted.id })).status).toBe(401);
  });
});
