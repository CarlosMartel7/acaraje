import fs from "fs";
import os from "os";
import path from "path";

import writeAuditContract from "../../templates/lib/audit/contract";
import { writeAuditContext } from "../../templates/lib/audit/context";
import { loadGeneratedModule } from "./generated-module";
import { auditTriggerSql } from "./audit-triggers";
import { DETAILED, PRODUCT, dropTriggers, events, insertProduct, prepare, products } from "./audit-capture";
import type { Dialect, TestDatabase } from "../audit-db/databases";

// Audit context checks written once and run on every database: tests/audit-context.test.ts on
// SQLite, tests/audit-db on PostgreSQL, MySQL and SQLite. They drive the panel's own Kysely
// lib/audit/context.ts, generated for each database, against the capture triggers.

const tmpDirs: string[] = [];

export function cleanupAuditModules(): void {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

/** A Kysely panel's lib/audit/contract.ts and lib/audit/context.ts, generated for `dialect`. */
export function auditModules(dialect: Dialect): { contract: any; context: any } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-audit-context-${dialect}-`));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, "lib", "audit"), { recursive: true });
  fs.writeFileSync(path.join(dir, "lib", "audit", "contract.ts"), writeAuditContract().toString());
  fs.writeFileSync(path.join(dir, "lib", "audit", "context.ts"), writeAuditContext("pure-sql", dialect).toString());
  return { contract: loadGeneratedModule(dir, "lib/audit/contract.ts"), context: loadGeneratedModule(dir, "lib/audit/context.ts") };
}

const q = (db: TestDatabase, name: string) => (db.dialect === "mysql" ? `\`${name}\`` : `"${name}"`);

async function markers(db: TestDatabase): Promise<number> {
  const [row] = await db.query(`SELECT COUNT(*) AS ${q(db, "n")} FROM ${q(db, "AuditLogs")} WHERE ${q(db, "operation")} = 'CONTEXT'`);
  return Number(row.n);
}

const ADMIN = { action: "Create", actor: "admin" };

// Inserts `count` products named after their position, in chunks a statement can carry.
async function insertMany(trx: any, count: number, name: (i: number) => string, from = 0): Promise<void> {
  for (let start = from; start < from + count; start += 500) {
    const end = Math.min(start + 500, from + count);
    await trx.insertInto("Product").values(Array.from({ length: end - start }, (_, i) => ({ name: name(start + i), status: "DRAFT" }))).execute();
  }
}

const SUMMARY = { ...DETAILED, mode: "Summary" as const };

export type ContextScenario = [name: string, run: (db: TestDatabase, modules: { contract: any; context: any }) => Promise<void>];

/** Each scenario wants a database whose client has exactly one connection. */
export const CONTEXT_SCENARIOS: ContextScenario[] = [
  [
    "a panel write records its action, verified actor and source; the next write on the same connection has none",
    async (db, { contract, context }) => {
      await prepare(db);
      await context.withAuditContext(db.db, ADMIN, (trx: any) => trx.insertInto("Product").values({ name: "Lamp" }).execute());
      await insertProduct(db, { name: "Desk" });
      const all = await events(db, contract);
      expect(all.map((event) => [event.operation, event.action, event.actor, event.source])).toEqual([
        ["INSERT", "Create", "admin", "panel"],
        ["INSERT", null, null, null],
      ]);
      expect(await markers(db)).toBe(0);
    },
  ],
  [
    "a rolled-back panel write leaves no context for the next write on the same connection",
    async (db, { contract, context }) => {
      await prepare(db);
      await expect(
        context.withAuditContext(db.db, { action: "Update", actor: "admin" }, async (trx: any) => {
          await trx.insertInto("Product").values({ name: "Lamp" }).execute();
          throw new Error("validation failed");
        }),
      ).rejects.toThrow("validation failed");
      await insertProduct(db, { name: "Desk" });
      const all = await events(db, contract);
      expect(all.map((event) => [event.action, event.actor, event.source])).toEqual([[null, null, null]]);
      expect(await products(db)).toEqual([expect.objectContaining({ name: "Desk" })]);
      expect(await markers(db)).toBe(0);
    },
  ],
  [
    "Create and Duplicate are both INSERTs, told apart by their action",
    async (db, { contract, context }) => {
      await prepare(db);
      await context.withAuditContext(db.db, ADMIN, (trx: any) => trx.insertInto("Product").values({ name: "Lamp" }).execute());
      await context.withAuditContext(db.db, { action: "Duplicate", actor: "admin" }, async (trx: any) => {
        await trx.insertInto("Product").values({ name: "Lamp" }).execute();
        await trx.insertInto("Product").values({ name: "Lamp" }).execute();
      });
      const all = await events(db, contract);
      expect(all.map((event) => [event.operation, event.action, event.affectedCount])).toEqual([
        ["INSERT", "Create", 1],
        ["INSERT", "Duplicate", 2],
      ]);
    },
  ],
  [
    "every change in the transaction carries the context, an update and a delete too",
    async (db, { contract, context }) => {
      await prepare(db);
      await insertProduct(db, { name: "Lamp" });
      await context.withAuditContext(db.db, { action: "Update", actor: "root@example.com (u-1)" }, (trx: any) =>
        trx.updateTable("Product").set({ status: "SOLD" }).execute(),
      );
      await context.withAuditContext(db.db, { action: "Delete", actor: null }, (trx: any) => trx.deleteFrom("Product").execute());
      const all = await events(db, contract);
      expect(all.map((event) => [event.operation, event.action, event.actor, event.source])).toEqual([
        ["INSERT", null, null, null],
        ["UPDATE", "Update", "root@example.com (u-1)", "panel"],
        // An unverified panel request keeps its action and source; its actor stays unknown.
        ["DELETE", "Delete", null, "panel"],
      ]);
    },
  ],
  [
    "a context that can't be closed rolls the change back",
    async (db, { contract, context }) => {
      await prepare(db);
      await expect(
        context.withAuditContext(db.db, ADMIN, async (trx: any) => {
          await trx.insertInto("Product").values({ name: "Lamp" }).execute();
          // Something removed the marker before the transaction ended.
          await trx.deleteFrom("AuditLogs").where("operation", "=", "CONTEXT").execute();
        }),
      ).rejects.toThrow("The audit context of this change couldn't be closed");
      expect(await products(db)).toEqual([]);
      expect(await events(db, contract)).toEqual([]);
    },
  ],
  [
    "without an AuditLogs table, panel writes work and write no marker",
    async (db, { context }) => {
      const ddl = {
        postgresql: `CREATE TABLE "Product" ("id" INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "name" TEXT)`,
        mysql: "CREATE TABLE `Product` (`id` INT AUTO_INCREMENT PRIMARY KEY, `name` VARCHAR(255))",
        sqlite: `CREATE TABLE "Product" ("id" INTEGER PRIMARY KEY, "name" TEXT)`,
      };
      await db.exec(ddl[db.dialect]);
      await context.withAuditContext(db.db, ADMIN, (trx: any) => trx.insertInto("Product").values({ name: "Lamp" }).execute());
      expect((await db.query(`SELECT ${q(db, "name")} FROM ${q(db, "Product")}`)).map((row) => row.name)).toEqual(["Lamp"]);
    },
  ],
  [
    "a bulk edit of hundreds of records is one event holding every changed record, and no-op rows are left out",
    async (db, { contract, context }) => {
      await prepare(db);
      await insertMany(db.db, 300, (i) => `Lamp ${i}`);
      // 50 of them already have the new status: the database skips their no-op updates' events.
      await db.db.updateTable("Product").set({ status: "SOLD" }).where("id", "<=", 50).execute();
      await context.withAuditContext(db.db, { action: "Update", actor: "admin" }, (trx: any) => trx.updateTable("Product").set({ status: "SOLD" }).execute());
      const update = (await events(db, contract)).filter((event) => event.action === "Update");
      expect(update).toHaveLength(1);
      expect(update[0]).toMatchObject({ operation: "UPDATE", affectedCount: 250, actor: "admin", source: "panel", captureMode: "Detailed" });
      expect(update[0].payload.payload.fields).toEqual(["status"]);
      expect(update[0].payload.payload.records).toHaveLength(250);
      expect(update[0].payload.payload.records[0]).toEqual({ key: { id: "51" }, before: { status: "DRAFT" }, after: { status: "SOLD" }, uncapturedFields: [] });
      expect(await pendingRows(db)).toBe(0);
    },
  ],
  [
    "a bulk delete is one event with each record's last values",
    async (db, { contract, context }) => {
      await prepare(db);
      await insertMany(db.db, 120, (i) => `Lamp ${i}`);
      await context.withAuditContext(db.db, { action: "Delete", actor: "admin" }, (trx: any) => trx.deleteFrom("Product").execute());
      const deletes = (await events(db, contract)).filter((event) => event.operation === "DELETE");
      expect(deletes).toHaveLength(1);
      expect(deletes[0]).toMatchObject({ action: "Delete", affectedCount: 120 });
      expect(deletes[0].payload.payload.records.map((record: any) => record.before.name)).toEqual(Array.from({ length: 120 }, (_, i) => `Lamp ${i}`));
    },
  ],
  [
    "each operation and table of one transaction is its own event, in the order first made",
    async (db, { contract, context }) => {
      await prepare(db);
      await insertProduct(db, { name: "Old" });
      await context.withAuditContext(db.db, { action: "Import", actor: "admin" }, async (trx: any) => {
        await insertMany(trx, 3, (i) => `New ${i}`);
        await trx.updateTable("Product").set({ status: "SOLD" }).where("name", "=", "Old").execute();
        await insertMany(trx, 2, (i) => `Newer ${i}`);
      });
      const panel = (await events(db, contract)).filter((event) => event.source === "panel");
      expect(panel.map((event) => [event.operation, event.affectedCount])).toEqual([
        ["INSERT", 5],
        ["UPDATE", 1],
      ]);
      expect(panel[0].payload.payload.records.map((record: any) => record.after.name)).toEqual(["New 0", "New 1", "New 2", "Newer 0", "Newer 1"]);
    },
  ],
  [
    "Summary keeps the changed fields and count, and the records' keys only when enabled",
    async (db, { contract, context }) => {
      await prepare(db, SUMMARY);
      await insertMany(db.db, 3, (i) => `Lamp ${i}`);
      await context.withAuditContext(db.db, { action: "Update", actor: "admin" }, (trx: any) => trx.updateTable("Product").set({ status: "SOLD", stock: 9 }).execute());
      const [withoutKeys] = (await events(db, contract)).filter((event) => event.action === "Update");
      expect(withoutKeys).toMatchObject({ captureMode: "Summary", affectedCount: 3, payload: { ok: true, payload: { version: 1, fields: ["status"] } } });
      expect(withoutKeys.payload.payload.records).toBeUndefined();

      await recapture(db, { ...SUMMARY, summaryKeys: true });
      const keys = (await products(db)).map((product) => String(product.id));
      await context.withAuditContext(db.db, { action: "Delete", actor: "admin" }, (trx: any) => trx.deleteFrom("Product").execute());
      const [withKeys] = (await events(db, contract)).filter((event) => event.action === "Delete");
      expect(withKeys).toMatchObject({ captureMode: "Summary", affectedCount: 3 });
      expect(withKeys.payload.payload.records).toEqual(keys.map((id) => ({ key: { id } })));
    },
  ],
  [
    "a change whose event would pass the size limit rolls back with guidance, and succeeds in smaller batches",
    async (db, { contract, context }) => {
      await prepare(db);
      // About 330 bytes a record: 16,000 records pass the 4 MiB limit, 4,000 stay well under it.
      const name = (i: number) => `${i}`.padEnd(250, "x");
      const err = await context
        .withAuditContext(db.db, { action: "Import", actor: "admin" }, (trx: any) => insertMany(trx, 16_000, name))
        .catch((caught: unknown) => caught);
      expect(err).toBeInstanceOf(context.AuditEventTooLargeError);
      expect(err).toMatchObject({ status: 413, tableName: "Product" });
      expect(err.message).toMatch(/Nothing was changed: make it again in smaller batches/);
      expect(await products(db)).toEqual([]);
      expect(await events(db, contract)).toEqual([]);

      for (let batch = 0; batch < 4; batch++) {
        await context.withAuditContext(db.db, { action: "Import", actor: "admin" }, (trx: any) => insertMany(trx, 4_000, name, batch * 4_000));
      }
      const imports = await events(db, contract);
      expect(imports.map((event) => [event.action, event.affectedCount])).toEqual(Array(4).fill(["Import", 4_000]));
      expect(await pendingRows(db)).toBe(0);
    },
  ],
  [
    "a reversal's events link the event it reverses; other writes leave the link empty",
    async (db, { contract, context }) => {
      await prepare(db);
      await insertProduct(db, { name: "Lamp", status: "DRAFT" });
      await context.withAuditContext(db.db, { action: "Update", actor: "admin" }, (trx: any) => trx.updateTable("Product").set({ status: "SOLD" }).execute());
      const [, update] = await events(db, contract);
      await context.withAuditContext(db.db, { action: "Restore", actor: "admin", originalEventId: update.id }, (trx: any) =>
        trx.updateTable("Product").set({ status: "DRAFT" }).execute(),
      );
      const all = await events(db, contract);
      expect(all.map((event) => [event.operation, event.action, event.originalEventId])).toEqual([
        ["INSERT", null, null],
        ["UPDATE", "Update", null],
        ["UPDATE", "Restore", update.id],
      ]);
    },
  ],
];

// Rows a panel transaction left pending (there should never be any once it ends).
async function pendingRows(db: TestDatabase): Promise<number> {
  const [row] = await db.query(`SELECT COUNT(*) AS ${q(db, "n")} FROM ${q(db, "AuditLogs")} WHERE ${q(db, "affectedCount")} = 0`);
  return Number(row.n);
}

// Reinstalls Product's triggers with `capture`.
async function recapture(db: TestDatabase, capture: typeof DETAILED): Promise<void> {
  await dropTriggers(db);
  for (const statement of auditTriggerSql(db.dialect, PRODUCT, capture).create) await db.exec(statement);
}
