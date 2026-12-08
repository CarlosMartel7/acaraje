import fs from "fs";
import os from "os";
import path from "path";

import writeAuditContract from "../../templates/lib/audit/contract";
import { writeAuditContext } from "../../templates/lib/audit/context";
import { loadGeneratedModule } from "./generated-module";
import { events, insertProduct, prepare, products } from "./audit-capture";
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
      expect(all.map((event) => [event.operation, event.action])).toEqual([
        ["INSERT", "Create"],
        ["INSERT", "Duplicate"],
        ["INSERT", "Duplicate"],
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
];
