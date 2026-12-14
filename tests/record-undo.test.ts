/**
 * Toast Undo's server side (templates/lib/crud/undo.ts): a single-record create, edit or delete
 * made offering Undo leaves its inverse in server memory under an opaque ticket bound to the
 * account, and redeeming the ticket runs that inverse once as an Undo. Pure-SQL panels (REST and
 * tRPC) run against a real in-memory SQLite database whose Category table is audited in Summary
 * mode only, through the panel's own route handlers and routers (tests/helpers/audit-panel.ts).
 * The inverse itself is lib/crud/reversals.ts's (tests/record-reversals.test.ts).
 */
import path from "path";

import { auditTableFromModel, auditTriggerSql } from "./helpers/audit-triggers";
import { auditLogSql } from "../src/shared/audit-log";
import { sqlParser } from "../src/steps/sql-parser";
import { ApiLayer } from "../src/shared/api-layer";
import { cleanupProjects, generatedProject, read } from "./helpers/generated-project";
import { loadGeneratedModule, TEST_ACTOR } from "./helpers/generated-module";
import { auditPanel } from "./helpers/audit-panel";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

afterAll(cleanupProjects);

// Undo actions live on globalThis, shared by every loaded copy of lib/crud/undo.ts.
const pending = () => (globalThis as { acarajeUndoActions?: Map<string, unknown> }).acarajeUndoActions;
beforeEach(() => pending()?.clear());

function openPanel(api: ApiLayer) {
  const dir = generatedProject({ orm: "pure-sql", api });
  const schema = sqlParser(path.join(dir, "database", "schema.sql"), "Sqlite");
  const category = schema.models.find((model) => model.name === "Category")!;
  const table = auditTableFromModel(category, schema.models.map((model) => model.name));
  // Summary capture: the events keep the record's key, never its values.
  const triggers = auditTriggerSql("sqlite", table, { operations: ["INSERT", "UPDATE", "DELETE"], fields: ["name"], mode: "Summary", summaryKeys: true });
  const { db } = createSqliteKysely(`${read(dir, "database/schema.sql")}\n${auditLogSql("sqlite")};\n${triggers.create.join(";\n")};`);
  const panel = auditPanel({
    dir,
    api,
    model: "Category",
    client: { "@/lib/db": { db } },
    readRow: (id) => db.selectFrom("Category").selectAll().where("id", "=", id).executeTakeFirstOrThrow(),
  });
  const undo = loadGeneratedModule(dir, "lib/crud/undo.ts", { "@/lib/db": { db } });
  return {
    ...panel,
    db,
    undo,
    categories: () => db.selectFrom("Category").selectAll().orderBy("id").execute(),
    events: () =>
      db.selectFrom("AuditLogs").select(["id", "operation", "action", "actor", "captureMode", "originalEventId"]).where("operation", "<>", "CONTEXT").orderBy("id").execute(),
    addProduct: async (categoryId: number) => {
      await db.insertInto("User").values({ email: "s" + Math.random() + "@x.io", name: "Seller" }).execute();
      const seller = await db.selectFrom("User").select("id").orderBy("id", "desc").executeTakeFirstOrThrow();
      await db.insertInto("Product").values({ name: "Lamp", price: "1", sellerId: seller.id, categoryId }).execute();
    },
  };
}

describe.each(["rest", "trpc"] as const)("a %s panel", (api) => {
  let panel: ReturnType<typeof openPanel>;
  beforeAll(() => {
    panel = openPanel(api);
  });
  beforeEach(async () => {
    await panel.db.deleteFrom("Product").execute();
    await panel.db.deleteFrom("Category").execute();
    await panel.db.deleteFrom("AuditLogs").execute();
  });

  test("Undo of a creation removes the record, once, recorded as an Undo linked to the creation, with Summary capture", async () => {
    const created = await panel.createWithUndo({ name: "Lighting" });
    expect(created.status).toBe(api === "rest" ? 201 : 200);
    expect(created.undo).toEqual({ id: expect.stringMatching(/^[0-9a-f]{48}$/), windowMs: 5000, holdMs: 60000 });
    // The browser gets only the opaque id: no key, values or version.
    expect(JSON.stringify(created.undo)).not.toContain("Lighting");

    const undone = await panel.redeemUndo(created.undo!.id);
    expect(undone).toMatchObject({ status: 200, body: { action: "Undo", operation: "DELETE", record: null } });
    expect(await panel.categories()).toEqual([]);
    const [insert, removal] = await panel.events();
    expect(insert).toMatchObject({ operation: "INSERT", action: "Create", captureMode: "Summary", originalEventId: null });
    expect(removal).toMatchObject({ operation: "DELETE", action: "Undo", actor: TEST_ACTOR, captureMode: "Summary", originalEventId: insert.id });

    // Replayed: the ticket names nothing any more, and its data is gone.
    expect(await panel.redeemUndo(created.undo!.id)).toEqual({ status: 404, body: { error: "This Undo is no longer available: it expired or was already used.", reason: "unavailable" } });
    expect(panel.undo.pendingUndoCount()).toBe(0);
  });

  test("Undo of an edit puts back the values the edit changed", async () => {
    const { body } = await panel.create({ name: "Lighting" });
    const edited = await panel.updateWithUndo(body.id, { name: "Lamps" });
    expect(edited.body).toMatchObject({ id: body.id, name: "Lamps" });

    expect(await panel.redeemUndo(edited.undo!.id)).toMatchObject({ status: 200, body: { operation: "UPDATE", record: { id: body.id, name: "Lighting" } } });
    expect(await panel.categories()).toEqual([{ id: body.id, name: "Lighting" }]);
    expect((await panel.events()).map((event: any) => [event.operation, event.action])).toEqual([
      ["INSERT", "Create"],
      ["UPDATE", "Update"],
      ["UPDATE", "Undo"],
    ]);
  });

  test("Undo of a deletion recreates the record with its original key and values", async () => {
    await panel.create({ name: "Garden" });
    const { body } = await panel.create({ name: "Lighting" });
    const removed = await panel.removeWithUndo(body.id);
    expect(removed.body).toEqual({ success: true });

    expect(await panel.redeemUndo(removed.undo!.id)).toMatchObject({ status: 200, body: { operation: "INSERT", record: { id: body.id, name: "Lighting" } } });
    expect((await panel.categories()).map((row: any) => row.name)).toEqual(["Garden", "Lighting"]);
  });

  test("a change after the write stops the Undo and keeps the current data; the ticket is used up", async () => {
    const { body } = await panel.create({ name: "Lighting" });
    const edited = await panel.updateWithUndo(body.id, { name: "Lamps" });
    await panel.db.updateTable("Category").set({ name: "Lamps & Lights" }).where("id", "=", body.id).execute();

    const refused = await panel.redeemUndo(edited.undo!.id);
    expect(refused).toEqual({ status: 409, body: expect.objectContaining({ reason: "changed", error: "This Category record changed since that change, so nothing was reversed." }) });
    expect(await panel.categories()).toEqual([{ id: body.id, name: "Lamps & Lights" }]);
    expect((await panel.redeemUndo(edited.undo!.id)).status).toBe(404);
  });

  test("a key used again after a deletion stops its Undo", async () => {
    const { body } = await panel.create({ name: "Lighting" });
    const removed = await panel.removeWithUndo(body.id);
    await panel.db.insertInto("Category").values({ id: body.id, name: "Garden" }).execute();

    expect(await panel.redeemUndo(removed.undo!.id)).toMatchObject({ status: 409, body: { reason: "key-in-use" } });
    expect(await panel.categories()).toEqual([{ id: body.id, name: "Garden" }]);
  });

  test("a deletion that affected related records offers no Undo; neither does removing a created record others now refer to", async () => {
    const { body } = await panel.create({ name: "Lighting" });
    await panel.addProduct(body.id);
    await panel.db.executeQuery({ sql: "PRAGMA foreign_keys = OFF", parameters: [] } as any);
    try {
      const removed = await panel.removeWithUndo(body.id);
      expect(removed).toMatchObject({ body: { success: true }, undo: null });
    } finally {
      await panel.db.executeQuery({ sql: "PRAGMA foreign_keys = ON", parameters: [] } as any);
    }

    const created = await panel.createWithUndo({ name: "Garden" });
    await panel.addProduct(created.body.id);
    expect(await panel.redeemUndo(created.undo!.id)).toMatchObject({ status: 409, body: { reason: "related-records" } });
    expect((await panel.categories()).map((row: any) => row.name)).toContain("Garden");
  });

  test("an Undo belongs to the account that made the write", async () => {
    const created = await panel.createWithUndo({ name: "Lighting" });
    expect(await panel.as("someone-else", () => panel.redeemUndo(created.undo!.id))).toEqual({
      status: 403,
      body: { error: "This Undo belongs to another account.", reason: "unavailable" },
    });
    // Refusing another account doesn't use it up.
    expect((await panel.redeemUndo(created.undo!.id)).status).toBe(200);
  });

  test("two redemptions at once run the inverse once", async () => {
    const created = await panel.createWithUndo({ name: "Lighting" });
    const answers = await Promise.all([panel.redeemUndo(created.undo!.id), panel.redeemUndo(created.undo!.id)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 404]);
    expect((await panel.events()).filter((event: any) => event.action === "Undo")).toHaveLength(1);
  });

  test("a write that doesn't offer Undo keeps nothing", async () => {
    const { body } = await panel.create({ name: "Lighting" });
    await panel.update(body.id, { name: "Lamps" });
    await panel.remove(body.id);
    expect(panel.undo.pendingUndoCount()).toBe(0);
  });
});

describe("the Undo store", () => {
  const dir = generatedProject({ orm: "pure-sql" });
  const undo = loadGeneratedModule(dir, "lib/crud/undo.ts", { "@/lib/db": { db: {} } });
  const reversal = { model: "Category", id: "1", write: { operation: "DELETE" }, expectedVersion: "v" };

  test("an Undo expires after its hold time, and its data is discarded", () => {
    const now = Date.now();
    const ticket = undo.issueUndo("ana", reversal, now);
    expect(undo.claimUndo(ticket.id, "ana", now + undo.UNDO_HOLD_MS - 1)).toEqual(reversal);

    const late = undo.issueUndo("ana", reversal, now);
    expect(() => undo.claimUndo(late.id, "ana", now + undo.UNDO_HOLD_MS)).toThrow(expect.objectContaining({ status: 404 }));
    expect(undo.pendingUndoCount()).toBe(0);
  });

  test("the server holds an Undo longer than the toast offers it, so a paused toast can still use it", () => {
    expect(undo.UNDO_WINDOW_MS).toBe(5000);
    expect(undo.UNDO_HOLD_MS).toBeGreaterThan(undo.UNDO_WINDOW_MS);
  });

  test("nothing is kept without a verified account", () => {
    expect(undo.issueUndo(null, reversal)).toBeNull();
    expect(undo.pendingUndoCount()).toBe(0);
  });

  test("the oldest Undo is discarded once the limit is reached", () => {
    const first = undo.issueUndo("ana", reversal);
    for (let i = 1; i < undo.MAX_PENDING_UNDOS; i++) undo.issueUndo("ana", reversal);
    expect(undo.pendingUndoCount()).toBe(undo.MAX_PENDING_UNDOS);
    undo.issueUndo("ana", reversal);
    expect(undo.pendingUndoCount()).toBe(undo.MAX_PENDING_UNDOS);
    expect(() => undo.claimUndo(first.id, "ana")).toThrow(expect.objectContaining({ status: 404 }));
  });
});

describe("which writes can be undone", () => {
  const SCHEMA = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Account {
  id        Int      @id @default(autoincrement())
  name      String
  updatedAt DateTime @updatedAt
  apiToken  String?
}
`;
  const dir = generatedProject({ orm: "prisma", schema: SCHEMA });
  const { planUndo } = loadGeneratedModule(dir, "lib/crud/undo.ts", { "@/lib/prisma": { prisma: {} } });
  const before = { id: 1, name: "Ana", updatedAt: new Date("2026-01-01T00:00:00Z"), apiToken: null };
  const after = { ...before, name: "Bea", updatedAt: new Date("2026-01-02T00:00:00Z") };

  test("an edit puts back only what it changed, leaving updatedAt to Prisma", () => {
    expect(planUndo("Account", { operation: "UPDATE", before, after }, 7)).toEqual({
      model: "Account",
      id: "1",
      originalEventId: 7,
      write: { operation: "UPDATE", values: { name: "Ana" } },
      expectedVersion: expect.any(String),
    });
  });

  test("a write that would need a credential, a key change or nothing at all can't be undone", () => {
    expect(planUndo("Account", { operation: "UPDATE", before, after: { ...after, apiToken: "secret" } })).toBeNull();
    expect(planUndo("Account", { operation: "UPDATE", before, after: { ...after, id: 2 } })).toBeNull();
    expect(planUndo("Account", { operation: "UPDATE", before, after: { ...before, updatedAt: after.updatedAt } })).toBeNull();
    expect(planUndo("Account", { operation: "DELETE", before: { ...before, apiToken: "secret" }, related: [] })).toBeNull();
    expect(planUndo("Nope", { operation: "INSERT", after })).toBeNull();
  });

  test("a deleted record without credentials comes back whole, unless others referred to it", () => {
    expect(planUndo("Account", { operation: "DELETE", before, related: [] })).toMatchObject({ id: "1", write: { operation: "INSERT", values: before } });
    expect(planUndo("Account", { operation: "DELETE", before, related: ["orders"] })).toBeNull();
  });
});
