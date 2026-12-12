/**
 * Audit Logs' context end to end: a generated pure-SQL panel (REST and tRPC) over a real SQLite
 * database with an AuditLogs table and capture triggers on Category. Every panel write reaches the
 * log with its action, the signed-in account and the panel as source; a write from outside the
 * panel keeps them unknown. Prisma panels pass the same context through lib/audit/context.ts's
 * Prisma flavour (tests/audit-context.test.ts).
 */
import path from "path";

import { auditTableFromModel, auditTriggerSql } from "./helpers/audit-triggers";
import { auditLogSql } from "../src/shared/audit-log";
import { sqlParser } from "../src/steps/sql-parser";
import { ApiLayer } from "../src/shared/api-layer";
import { cleanupProjects, generatedProject, read } from "./helpers/generated-project";
import { TEST_ACTOR } from "./helpers/generated-module";
import { auditPanel } from "./helpers/audit-panel";
import { createSqliteKysely } from "./helpers/sqlite-kysely";
import { normalizeCatalog } from "../src/triggers/catalog";
import { writeParsedTriggersFile } from "../src/triggers/parsed-triggers";

afterAll(cleanupProjects);

function openPanel(api: ApiLayer) {
  const dir = generatedProject({ orm: "pure-sql", api });
  const schema = sqlParser(path.join(dir, "database", "schema.sql"), "Sqlite");
  const category = schema.models.find((model) => model.name === "Category")!;
  const table = auditTableFromModel(category, schema.models.map((model) => model.name));
  const triggers = auditTriggerSql("sqlite", table, { operations: ["INSERT", "UPDATE", "DELETE"], fields: ["id", "name"], mode: "Detailed", summaryKeys: false });
  const { db } = createSqliteKysely(`${read(dir, "database/schema.sql")}\n${auditLogSql("sqlite")};\n${triggers.create.join(";\n")};`);
  // The catalog as \`acaraje triggers sync\` records it: SQLite keeps each trigger's own text.
  const rows = triggers.create.map((statement) => ({ name: statement.match(/^CREATE TRIGGER "([^"]+)"/)![1], table_name: "Category", definition: statement }));
  writeParsedTriggersFile({ status: "verified", inspectedAt: "2026-12-11T10:00:00.000Z", catalog: normalizeCatalog("sqlite", rows) }, dir);
  const panel = auditPanel({
    dir,
    api,
    model: "Category",
    client: { "@/lib/db": { db } },
    readRow: (id) => db.selectFrom("Category").selectAll().where("id", "=", id).executeTakeFirstOrThrow(),
  });

  return {
    ...panel,
    db,
    duplicate: (id: number, values: Record<string, unknown>) => panel.duplicate(id, 1, values),
    removeManyResult: async (ids: number[]) => {
      const answer = await panel.removeMany(ids);
      return { status: answer.status, error: answer.body?.error as string | undefined };
    },
    events: () => db.selectFrom("AuditLogs").select(["operation", "action", "actor", "source", "affectedCount"]).orderBy("id").execute(),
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
    expect(all.body.setup).toEqual({ state: "ready", capturedTables: ["Category"], capture: { status: "verified", inspectedAt: "2026-12-11T10:00:00.000Z", tables: ["Category"] } });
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

  test("a record's history holds only its own captured changes, newest first, and refreshes after a save", async () => {
    const panel = openPanel(api);
    const history = async (input: Record<string, unknown>) => panel.history({ model: "Category", ...input });
    await panel.create({ name: "Lighting" });
    await panel.create({ name: "Rugs" });
    // A duplication of Lighting (Edit before duplication): an INSERT event with the Duplicate action.
    await panel.duplicate(1, { name: "Lighting (copy)" });
    await panel.db.updateTable("Category").set({ name: "Rugs and mats" }).where("id", "=", 2).execute();

    const lighting = await history({ id: "1" });
    expect(lighting.status).toBe(200);
    expect(lighting.body).toMatchObject({ setup: { state: "ready", capturedTables: ["Category"] }, identity: { table: "Category", key: { id: "1" } }, unidentifiable: null, previousRecord: null });
    expect(lighting.body.events.map((event: any) => [event.operation, event.action, event.actor, event.source])).toEqual([["INSERT", "Create", TEST_ACTOR, "panel"]]);
    expect(lighting.body.events[0].changes).toEqual([{ after: { id: 1, name: "Lighting" } }]);

    // A save is a new event, at the top on the next read (the History tab reads it again).
    await panel.update(1, { name: "Lamps" });
    const saved = await history({ id: "01" });
    expect(saved.body.events.map((event: any) => event.operation)).toEqual(["UPDATE", "INSERT"]);
    expect(saved.body.events[0]).toMatchObject({ fields: ["name"], changes: [{ before: { name: "Lighting" }, after: { name: "Lamps" } }] });

    // The copy's history: its own values only, never Rugs' or Lighting's.
    const copy = await history({ id: "3" });
    expect(copy.body.events).toEqual([expect.objectContaining({ operation: "INSERT", action: "Duplicate", changes: [{ after: { id: 3, name: "Lighting (copy)" } }] })]);
    // An external change keeps an unknown actor and source.
    expect((await history({ id: "2" })).body.events[0]).toMatchObject({ operation: "UPDATE", actor: null, source: null });

    // Paging through the endpoint, by the cursor it returns.
    const first = await history({ id: "1", limit: "1" });
    expect(first.body.events.map((event: any) => event.operation)).toEqual(["UPDATE"]);
    const rest = await history({ id: "1", limit: "1", cursor: String(first.body.nextCursor) });
    expect(rest.body).toMatchObject({ events: [{ operation: "INSERT" }], nextCursor: null });

    // Each event links to its own detail in Audit Logs.
    const linked = await panel.auditRead("event", { id: saved.body.events[0].id });
    expect(linked.body.event).toMatchObject({ id: saved.body.events[0].id, operation: "UPDATE" });

    // A deleted and reused key: the history starts after the deletion.
    await panel.remove(3);
    await panel.db.insertInto("Category").values({ id: 3, name: "Reused" }).execute();
    const reused = await history({ id: "3" });
    expect(reused.body.events.map((event: any) => event.operation)).toEqual(["INSERT"]);
    expect(reused.body.events[0].changes).toEqual([{ after: { id: 3, name: "Reused" } }]);
    expect(reused.body.previousRecord).toMatchObject({ eventId: expect.any(Number) });

    // Only the panel's models, valid ids, and a signed-in session.
    expect((await panel.history({ model: "AuditLogs", id: "1" })).status).toBe(404);
    expect((await history({ id: "one" })).status).toBe(400);
    expect((await history({})).status).toBe(400);
    panel.session.signedIn = false;
    expect((await history({ id: "1" })).status).toBe(401);
  });
});
