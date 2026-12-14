/**
 * Record History's Revert (templates/lib/audit/restore-plan.ts and restore.ts): which edits a
 * record's timeline offers to revert, the review of current and restored values, and the revert
 * itself. Pure-SQL panels run against a real in-memory SQLite database with the AuditLogs table and
 * capture triggers, through the panel's own lib/audit/database.ts; Prisma panels against the
 * in-memory stand-in in tests/helpers/fake-prisma.ts, with the audit events it reads given directly.
 */
import path from "path";

import { auditTableFromModel, auditTriggerSql } from "./helpers/audit-triggers";
import { auditLogSql } from "../src/shared/audit-log";
import { sqlParser } from "../src/steps/sql-parser";
import { cleanupProjects, generatedProject, read } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";
import { fakePrisma } from "./helpers/fake-prisma";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

afterAll(cleanupProjects);

const ADMIN = "ana (u-1)";

describe("pure SQL on SQLite", () => {
  const dir = generatedProject({ orm: "pure-sql" });
  const schema = sqlParser(path.join(dir, "database", "schema.sql"), "Sqlite");
  const names = schema.models.map((model) => model.name);

  let db: any;
  let close: () => void;
  let restore: any;
  let history: any;
  let context: any;
  let query: (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

  // Product in Detailed mode (every column), Category in Summary mode with keys.
  function triggers(): string[] {
    const table = (name: string) => auditTableFromModel(schema.models.find((model) => model.name === name)!, names);
    const product = table("Product");
    const category = table("Category");
    return [
      ...auditTriggerSql("sqlite", product, { operations: ["INSERT", "UPDATE", "DELETE"], fields: product.columns.map((c) => c.name), mode: "Detailed", summaryKeys: false }).create,
      ...auditTriggerSql("sqlite", category, { operations: ["INSERT", "UPDATE", "DELETE"], fields: ["name"], mode: "Summary", summaryKeys: true }).create,
    ];
  }

  beforeEach(async () => {
    ({ db, close } = createSqliteKysely(`${read(dir, "database/schema.sql")}\n${auditLogSql("sqlite")};\n${triggers().join(";\n")};`));
    const client = { "@/lib/db": { db } };
    restore = loadGeneratedModule(dir, "lib/audit/restore.ts", client);
    history = loadGeneratedModule(dir, "lib/audit/record-history.ts", client);
    context = loadGeneratedModule(dir, "lib/audit/context.ts", client);
    query = loadGeneratedModule(dir, "lib/audit/database.ts", client).auditQuery;

    await db.insertInto("User").values({ email: "ana@x.io", name: "Ana" }).execute();
    await db.insertInto("Category").values({ name: "Lighting" }).execute();
    for (const name of ["Lamp", "Desk"]) {
      await db.insertInto("Product").values({ name, price: "19.90", stock: 4, status: "PUBLISHED", sellerId: 1, categoryId: 1 }).execute();
    }
  });
  afterEach(() => close());

  const product = (id: number) => db.selectFrom("Product").selectAll().where("id", "=", id).executeTakeFirst();
  const events = () => db.selectFrom("AuditLogs").selectAll().where("operation", "<>", "CONTEXT").orderBy("id").execute();
  const timeline = async (model: string, id: string) => {
    const lookup = await history.lookUpRecordHistory(query, { model, id, limit: 20 });
    return lookup.result.events;
  };
  async function edit(id: number, values: Record<string, unknown>): Promise<number> {
    await context.withAuditContext(db, { action: "Update", actor: ADMIN }, (trx: any) => trx.updateTable("Product").set(values).where("id", "=", id).execute());
    return (await events()).at(-1).id;
  }

  test("the timeline offers Revert on complete edits only", async () => {
    const update = await edit(1, { stock: 9 });
    const items = await timeline("Product", "1");
    expect(items.map((item: any) => [item.id, item.operation, item.revertible])).toEqual([
      [update, "UPDATE", true],
      [expect.any(Number), "INSERT", false],
    ]);
  });

  test("the review shows each changed field's current value and the value it had before the edit", async () => {
    const update = await edit(1, { stock: 9, status: "ARCHIVED" });
    await db.updateTable("Product").set({ stock: 11 }).where("id", "=", 1).execute();

    const preview = await restore.previewRestore(query, { model: "product", id: "1", event: update });
    expect(preview.ok).toBe(true);
    expect(preview.result.fields).toEqual([
      { field: "stock", column: "stock", type: "INTEGER", current: 11, restored: 4 },
      { field: "status", column: "status", type: "TEXT", current: "ARCHIVED", restored: "PUBLISHED" },
    ]);
    expect(preview.result.version).toEqual(expect.any(String));
  });

  test("a confirmed revert restores every captured value as one Restore linked to the edit, and appears in the history", async () => {
    const update = await edit(1, { stock: 9, status: "ARCHIVED" });
    const preview = await restore.previewRestore(query, { model: "Product", id: "1", event: update });

    const reverted = await restore.restoreEdit(query, { model: "Product", id: "1", event: update, version: preview.result.version }, ADMIN);

    expect(reverted).toMatchObject({ ok: true, result: { action: "Restore", operation: "UPDATE", record: { id: 1, stock: 4, status: "PUBLISHED" } } });
    expect(await product(1)).toMatchObject({ stock: 4, status: "PUBLISHED" });
    const last = (await events()).at(-1);
    expect(last).toMatchObject({ operation: "UPDATE", action: "Restore", actor: ADMIN, source: "panel", originalEventId: update });
    const [newest] = await timeline("Product", "1");
    expect(newest).toMatchObject({ id: last.id, action: "Restore", revertible: true });
  });

  test("a change after the review stops the revert and asks for a fresh review", async () => {
    const update = await edit(1, { stock: 9 });
    const preview = await restore.previewRestore(query, { model: "Product", id: "1", event: update });
    await db.updateTable("Product").set({ name: "Lamp XL" }).where("id", "=", 1).execute();

    const reverted = await restore.restoreEdit(query, { model: "Product", id: "1", event: update, version: preview.result.version }, ADMIN);
    expect(reverted).toEqual({ ok: false, status: 409, reason: "changed", error: "This Product record changed since you reviewed it, so nothing was reversed." });
    expect(await product(1)).toMatchObject({ stock: 9, name: "Lamp XL" });

    // The new review shows the change, and confirming it goes through.
    const again = await restore.previewRestore(query, { model: "Product", id: "1", event: update });
    expect(again.result.version).not.toBe(preview.result.version);
    expect((await restore.restoreEdit(query, { model: "Product", id: "1", event: update, version: again.result.version }, ADMIN)).ok).toBe(true);
    expect(await product(1)).toMatchObject({ stock: 4, name: "Lamp XL" });
  });

  test("a Detailed bulk edit is reverted only for the open record", async () => {
    await context.withAuditContext(db, { action: "Update", actor: ADMIN }, (trx: any) => trx.updateTable("Product").set({ stock: 0 }).execute());
    const bulk = (await events()).at(-1);
    expect(bulk.affectedCount).toBe(2);

    const preview = await restore.previewRestore(query, { model: "Product", id: "2", event: bulk.id });
    expect(preview.result.fields).toEqual([expect.objectContaining({ field: "stock", current: 0, restored: 4 })]);
    await restore.restoreEdit(query, { model: "Product", id: "2", event: bulk.id, version: preview.result.version }, ADMIN);

    expect(await product(2)).toMatchObject({ stock: 4 });
    expect(await product(1)).toMatchObject({ stock: 0 });
  });

  test("a Summary event stays available for inspection but can't be reverted", async () => {
    await db.updateTable("Category").set({ name: "Lamps" }).where("id", "=", 1).execute();
    const [item] = await timeline("Category", "1");
    expect(item).toMatchObject({ operation: "UPDATE", captureMode: "Summary", revertible: false });

    expect(await restore.previewRestore(query, { model: "Category", id: "1", event: item.id })).toEqual({
      ok: false,
      status: 422,
      error: "This event keeps the record's key but not its values.",
    });
  });

  test("an edit whose values weren't all captured can't be reverted", async () => {
    await db
      .insertInto("AuditLogs")
      .values({
        tableName: "Product",
        operation: "UPDATE",
        captureMode: "Detailed",
        affectedCount: 1,
        payload: JSON.stringify({ version: 1, fields: ["stock"], records: [{ key: { id: "1" }, before: {}, after: { stock: 9 } }] }),
      })
      .execute();
    const [item] = await timeline("Product", "1");
    expect(item.revertible).toBe(false);
    expect(await restore.previewRestore(query, { model: "Product", id: "1", event: item.id })).toMatchObject({
      ok: false,
      status: 422,
      error: "Not every value this edit changed was captured, so it can't be reverted as a whole.",
    });
  });

  test("an older Detailed event stays visible but cannot prove the edit was fully captured", async () => {
    const event = await edit(1, { stock: 9 });
    const audit = (await events()).at(-1);
    const payload = JSON.parse(audit.payload);
    delete payload.records[0].uncapturedFields;
    await db.updateTable("AuditLogs").set({ payload: JSON.stringify(payload) }).where("id", "=", event).execute();

    expect((await timeline("Product", "1"))[0]).toMatchObject({ id: event, fields: ["stock"], revertible: false });
    expect(await restore.previewRestore(query, { model: "Product", id: "1", event })).toMatchObject({
      status: 422,
      error: expect.stringContaining("doesn't say whether all changed values were captured"),
    });
  });

  test("one record's omitted changes don't block another record in the same audit event", async () => {
    const table = auditTableFromModel(schema.models.find((model) => model.name === "Product")!, names);
    const sql = auditTriggerSql("sqlite", table, { operations: ["UPDATE"], fields: ["stock"], mode: "Detailed", summaryKeys: false });
    for (const statement of [...sql.drop, ...sql.create]) await query(statement, []);
    await context.withAuditContext(db, { action: "Update", actor: ADMIN }, async (trx: typeof db) => {
      await trx.updateTable("Product").set({ name: "Renamed", stock: 9 }).where("id", "=", 1).execute();
      await trx.updateTable("Product").set({ stock: 9 }).where("id", "=", 2).execute();
    });
    const bulk = (await events()).at(-1);
    expect((await timeline("Product", "1"))[0]).toMatchObject({ id: bulk.id, revertible: false });
    expect((await timeline("Product", "2"))[0]).toMatchObject({ id: bulk.id, revertible: true });
  });

  test("only an event of this record's own history can be reverted", async () => {
    const other = await edit(2, { stock: 1 });
    expect(await restore.previewRestore(query, { model: "Product", id: "1", event: other })).toEqual({
      ok: false,
      status: 404,
      error: "This event isn't part of this record's history.",
    });

    // An edit of an earlier record whose key was deleted and used again.
    const old = await edit(1, { stock: 2 });
    await db.deleteFrom("Product").where("id", "=", 1).execute();
    await db.insertInto("Product").values({ id: 1, name: "Chair", price: "5", stock: 2, sellerId: 1, categoryId: 1 }).execute();
    expect(await restore.restoreEdit(query, { model: "Product", id: "1", event: old, version: "x" }, ADMIN)).toMatchObject({ ok: false, status: 404 });
    expect(await product(1)).toMatchObject({ name: "Chair", stock: 2 });
  });

  test("an unknown model, an invalid id and a missing record are reported", async () => {
    const update = await edit(1, { stock: 9 });
    expect(await restore.previewRestore(query, { model: "Nope", id: "1", event: update })).toMatchObject({ ok: false, status: 404 });
    expect(await restore.previewRestore(query, { model: "Product", id: "", event: update })).toMatchObject({ ok: false, status: 400 });
    await db.deleteFrom("Product").where("id", "=", 1).execute();
    expect(await restore.previewRestore(query, { model: "Product", id: "1", event: update })).toMatchObject({ ok: false, status: 404 });
  });
});

describe("Prisma", () => {
  const SCHEMA = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Product {
  id        Int      @id @default(autoincrement())
  name      String   @map("product_name")
  price     Decimal
  views     BigInt
  active    Boolean
  launchAt  DateTime
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  apiToken  String?
  @@map("products")
}
`;
  const dir = generatedProject({ orm: "prisma", schema: SCHEMA });
  const restorePlan = loadGeneratedModule(dir, "lib/audit/restore-plan.ts").restorePlan;

  const item = (changes: unknown[], extra: Record<string, unknown> = {}) => ({
    id: 5,
    operation: "UPDATE",
    captureMode: "Detailed",
    payloadError: null,
    batchFields: null,
    keyChangedFrom: null,
    uncapturedFields: [],
    fields: [],
    changes,
    ...extra,
  });

  test("a revert restores schema fields by their columns, the first value before the edit, and leaves @updatedAt to Prisma", () => {
    const plan = restorePlan(
      "Product",
      item([
        { before: { product_name: "Lamp", updatedAt: "2026-01-01T00:00:00" }, after: { product_name: "Lamp 2", updatedAt: "2026-01-02T00:00:00" } },
        { before: { product_name: "Lamp 2" }, after: { product_name: "Lamp 3" } },
      ]),
    );
    expect(plan).toEqual({ ok: true, fields: [{ field: "name", column: "product_name", type: "String", captured: "Lamp" }] });
    expect(restorePlan("Product", item(
      [{ before: { product_name: "Lamp" }, after: { product_name: "Lamp 2" } }],
      { uncapturedFields: ["updatedAt"] },
    ))).toEqual(plan);
    expect(restorePlan("Product", item(
      [{ before: { product_name: "Lamp" }, after: { product_name: "Lamp 2" } }],
      { uncapturedFields: ["createdAt"] },
    ))).toMatchObject({ ok: false });
  });

  test("an event that isn't a complete edit of this record's fields can't be reverted, and says why", () => {
    const reason = (value: unknown) => (restorePlan("Product", value) as { reason?: string }).reason;
    expect(reason(item([], { operation: "INSERT" }))).toBe("Only edits can be reverted.");
    expect(reason(item([], { batchFields: ["name"] }))).toBe("This event keeps the record's key but not its values.");
    expect(reason(item([{ before: {}, after: {} }], { keyChangedFrom: "4" }))).toBe("This edit changed the record's key.");
    expect(reason(item([{ before: { gone: 1 }, after: { gone: 2 } }]))).toBe("gone is no longer a field of Product.");
    expect(reason(item([{ before: { apiToken: "a" }, after: { apiToken: "b" } }]))).toBe("This edit changed apiToken, whose values the panel never keeps.");
    expect(reason(item([{ before: { updatedAt: "a" }, after: { updatedAt: "b" } }]))).toBe("This edit only changed values the database sets itself.");
    expect(reason(item([{ before: {}, after: {} }]))).toBe("No values were captured for this edit (only fields that aren't monitored changed).");
  });

  test("captured values are written in Prisma's own types", async () => {
    const before = { product_name: "Lamp", price: "19.90", views: "9007199254740993", active: 1, launchAt: "2026-03-01T10:00:00.5" };
    const after = { product_name: "Desk", price: "5.00", views: "1", active: 0, launchAt: "2026-04-01T10:00:00" };
    const event = { id: 5, occurredAt: "2026-04-01T10:00:00.000Z", tableName: "products", operation: "UPDATE", captureMode: "Detailed", affectedCount: 1, payload: { version: 1, fields: Object.keys(after), records: [{ key: { id: "1" }, before, after, uncapturedFields: [] }] } };
    // The audit queries this revert runs: the table's columns and triggers, the record's beginning (none), then the event.
    const query = async (sql: string) => {
      if (/information_schema\.columns/.test(sql)) return ["id", "occurredAt", "tableName", "operation", "action", "actor", "source", "captureMode", "affectedCount", "payload", "originalEventId"].map((name) => ({ name }));
      if (/"payload" FROM "AuditLogs"/.test(sql)) return [event];
      return [];
    };
    const fake = fakePrisma({ product: [{ id: 1, name: "Desk", price: "5.00", views: 1n, active: false, launchAt: new Date("2026-04-01T10:00:00Z") }] }, { withLedger: false });
    const restore = loadGeneratedModule(dir, "lib/audit/restore.ts", { "@/lib/prisma": { prisma: fake.prisma } });

    const preview = await restore.previewRestore(query, { model: "Product", id: "1", event: 5 });
    expect(preview.result.fields.map((field: any) => [field.field, field.current, field.restored])).toEqual([
      ["name", "Desk", "Lamp"],
      ["price", "5.00", "19.90"],
      ["views", "1", "9007199254740993"],
      ["active", false, 1],
      ["launchAt", "2026-04-01T10:00:00.000Z", "2026-03-01T10:00:00.5"],
    ]);
    const reverted = await restore.restoreEdit(query, { model: "Product", id: "1", event: 5, version: preview.result.version }, ADMIN);
    expect(reverted.ok).toBe(true);
    expect(fake.tables().product[0]).toEqual({
      id: 1,
      name: "Lamp",
      price: "19.90",
      views: 9007199254740993n,
      active: true,
      launchAt: new Date("2026-03-01T10:00:00.500Z"),
    });
  });
});
