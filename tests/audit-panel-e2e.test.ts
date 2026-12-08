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

// The panel's own server/trpc/init.ts runs (its internalError is what tRPC callers see), over a
// "@trpc/server" whose procedures can be called with their validated input.
function trpcServer() {
  const builder = (schema?: any): any => ({
    input: (next: any) => builder(next),
    use: () => builder(schema),
    query: (fn: any) => ({ call: (input: any) => fn({ input: schema ? schema.parse(input) : input, ctx: {} }) }),
    mutation: (fn: any) => ({ call: (input: any) => fn({ input: schema ? schema.parse(input) : input, ctx: {} }) }),
  });
  return {
    "@trpc/server": { TRPCError: TRPCErrorStub, initTRPC: { context: () => ({ create: () => ({ router: (procedures: any) => procedures, procedure: builder() }) }) } },
    "@/lib/auth/require-auth": { requireAuth: async () => ({}), AuthError: class extends Error {} },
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

  const stubs = { "@/lib/db": { db }, "next/server": nextServerStub, ...trpcServer() };
  const { recordVersion } = loadGeneratedModule(dir, "lib/crud/duplication.ts");
  const router = api === "trpc" ? loadGeneratedModule(dir, "server/trpc/routers/crud/index.ts", stubs).crudRouter : null;
  const index = () => loadGeneratedModule(dir, "app/api/crud/Category/route.ts", stubs);
  const byId = () => loadGeneratedModule(dir, "app/api/crud/Category/[id]/route.ts", stubs);
  const params = (id: unknown) => ({ params: Promise.resolve({ id: String(id) }) });
  const json = (body: unknown) => ({ json: async () => body });
  const model = "Category";

  return {
    db,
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
});
