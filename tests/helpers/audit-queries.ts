import fs from "fs";
import os from "os";
import path from "path";

import writeAuditContract from "../../templates/lib/audit/contract";
import { writeAuditContext } from "../../templates/lib/audit/context";
import { writeAuditDatabase, writeAuditQueries } from "../../templates/lib/audit/queries";
import writeDuplication from "../../templates/lib/crud/duplication";
import writeTriggerRead from "../../templates/lib/triggers/read";
import { CATALOG_QUERIES, normalizeCatalog } from "../../src/triggers/catalog";
import { auditLogSql } from "../../src/shared/audit-log";
import { loadGeneratedModule } from "./generated-module";
import { prepare } from "./audit-capture";
import type { Dialect, TestDatabase } from "../audit-db/databases";

// Audit Logs' read-only queries (templates/lib/audit/queries.ts), written once and run on every
// database: tests/audit-queries.test.ts on SQLite, tests/audit-db on PostgreSQL, MySQL and SQLite.
// They run the panel's own lib/audit/queries.ts through its Kysely lib/audit/database.ts.

const tmpDirs: string[] = [];

export function cleanupQueryModules(): void {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

export interface QueryModules {
  queries: any;
  context: any;
  /** The panel's own query runner, over this database's Kysely client. */
  run: (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;
  /**
   * Records the database's trigger catalog in the panel's lib/parsed-triggers.ts, as
   * `acaraje triggers sync` does. Until then the catalog is unavailable.
   */
  syncTriggers: () => Promise<void>;
}

/** A Kysely panel's lib/audit/{contract,context,queries,database}.ts for `db`. */
export function queryModules(db: TestDatabase): QueryModules {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-audit-queries-${db.dialect}-`));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, "lib", "audit"), { recursive: true });
  fs.mkdirSync(path.join(dir, "lib", "crud"), { recursive: true });
  fs.mkdirSync(path.join(dir, "lib", "triggers"), { recursive: true });
  const files: Record<string, string> = {
    "lib/audit/contract.ts": writeAuditContract().toString(),
    "lib/audit/context.ts": writeAuditContext("pure-sql", db.dialect).toString(),
    "lib/audit/queries.ts": writeAuditQueries(db.dialect).toString(),
    "lib/audit/database.ts": writeAuditDatabase("pure-sql").toString(),
    "lib/crud/duplication.ts": writeDuplication().toString(),
    "lib/triggers/read.ts": writeTriggerRead().toString(),
  };
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
  // lib/parsed-triggers.ts, which `syncTriggers` fills in.
  const parsedTriggers: { parsedTriggers: Triggers.ParsedTriggers } = { parsedTriggers: { status: "unavailable", reason: "The trigger catalog hasn't been read yet." } };
  const stubs = {
    "@/lib/db": { db: db.db },
    "@/lib/parsed-schema": { parsedSchema: { models: [], enums: [], relations: [] } },
    "@/lib/parsed-triggers": parsedTriggers,
  };
  // One load for the whole tree, so every module shares the same contract.
  const database = loadGeneratedModule(dir, "lib/audit/database.ts", stubs);
  return {
    queries: loadGeneratedModule(dir, "lib/audit/queries.ts", stubs),
    context: loadGeneratedModule(dir, "lib/audit/context.ts", stubs),
    run: database.auditQuery,
    syncTriggers: async () => {
      const catalog = normalizeCatalog(db.dialect, await db.query(CATALOG_QUERIES[db.dialect]));
      parsedTriggers.parsedTriggers = { status: "verified", inspectedAt: "2026-12-11T10:00:00.000Z", catalog };
    },
  };
}

// Which tables are captured, before the trigger catalog has been read.
const NOT_READ = { status: "unavailable", reason: "The trigger catalog hasn't been read yet." };

const q = (dialect: Dialect, name: string) => (dialect === "mysql" ? `\`${name}\`` : `"${name}"`);

// An instant given in epoch milliseconds, as each database writes it into occurredAt.
const AT: Record<Dialect, string> = {
  postgresql: "to_timestamp(? / 1000.0)",
  mysql: "FROM_UNIXTIME(? / 1000)",
  sqlite: "strftime('%Y-%m-%dT%H:%M:%fZ', ? / 1000.0, 'unixepoch')",
};

export interface EventRow {
  at: string;
  table?: string;
  operation?: string;
  action?: string | null;
  actor?: string | null;
  source?: string | null;
  captureMode?: string;
  affectedCount?: number;
  payload?: unknown;
}

/** Writes one event the way any source of the contract would. */
export async function insertEvent(db: TestDatabase, event: EventRow): Promise<void> {
  const columns = ["occurredAt", "tableName", "operation", "action", "actor", "source", "captureMode", "affectedCount", "payload"];
  const payload = event.payload ?? { version: 1, fields: [] };
  await db.query(
    `INSERT INTO ${q(db.dialect, "AuditLogs")} (${columns.map((column) => q(db.dialect, column)).join(", ")}) VALUES (${AT[db.dialect]}, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      Date.parse(event.at),
      event.table ?? "Product",
      event.operation ?? "INSERT",
      event.action ?? null,
      event.actor ?? null,
      event.source ?? null,
      event.captureMode ?? "Detailed",
      event.affectedCount ?? 1,
      typeof payload === "string" ? payload : JSON.stringify(payload),
    ],
  );
}

export async function createAuditLogs(db: TestDatabase): Promise<void> {
  await db.exec(auditLogSql(db.dialect));
}

// Every page of the list, following nextCursor.
async function allPages(modules: QueryModules, input: Record<string, unknown>): Promise<number[][]> {
  const pages: number[][] = [];
  let cursor: number | undefined;
  do {
    const page = await modules.queries.listAuditEvents(modules.run, modules.queries.auditListInput.parse({ ...input, ...(cursor ? { cursor } : {}) }));
    pages.push(page.events.map((event: any) => event.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return pages;
}

const list = async (modules: QueryModules, input: Record<string, unknown> = {}) =>
  modules.queries.listAuditEvents(modules.run, modules.queries.auditListInput.parse(input));
const ids = async (modules: QueryModules, input: Record<string, unknown> = {}) => (await list(modules, input)).events.map((event: any) => event.id);
const detail = async (modules: QueryModules, input: Record<string, unknown>) =>
  modules.queries.readAuditEventDetail(modules.run, modules.queries.auditEventInput.parse(input));

export type QueryScenario = [name: string, run: (db: TestDatabase, modules: QueryModules) => Promise<void>];

export const QUERY_SCENARIOS: QueryScenario[] = [
  [
    "without an AuditLogs table the list reports unconfigured capture; a table missing contract columns, incompatible",
    async (db, modules) => {
      expect(await list(modules)).toEqual({ setup: { state: "unconfigured" }, events: [], nextCursor: null });
      await db.exec(`CREATE TABLE ${q(db.dialect, "AuditLogs")} (${q(db.dialect, "id")} INTEGER PRIMARY KEY, ${q(db.dialect, "tableName")} TEXT)`);
      const result = await list(modules);
      expect(result.setup).toEqual({ state: "incompatible", missing: expect.arrayContaining(["occurredAt", "payload", "affectedCount"]) });
      expect(result.events).toEqual([]);
      expect(await detail(modules, { id: 1 })).toEqual({ setup: result.setup, event: null });
    },
  ],
  [
    "an empty log is ready and empty",
    async (db, modules) => {
      await createAuditLogs(db);
      expect(await list(modules)).toEqual({ setup: { state: "ready", capturedTables: [], capture: NOT_READ }, events: [], nextCursor: null });
    },
  ],
  [
    "events come newest first, the id breaking ties, and paging visits each exactly once",
    async (db, modules) => {
      await createAuditLogs(db);
      // Three events share an instant; ids 1..6 in insertion order.
      for (const at of ["2026-03-01T10:00:00Z", "2026-03-02T10:00:00Z", "2026-03-02T10:00:00Z", "2026-03-02T10:00:00Z", "2026-03-01T09:00:00Z", "2026-03-03T10:00:00Z"]) {
        await insertEvent(db, { at });
      }
      expect(await ids(modules)).toEqual([6, 4, 3, 2, 1, 5]);
      expect(await allPages(modules, { limit: 2 })).toEqual([[6, 4], [3, 2], [1, 5]]);
      const [first] = (await list(modules)).events;
      expect(first).toMatchObject({ id: 6, occurredAt: "2026-03-03T10:00:00.000Z", tableName: "Product", operation: "INSERT", fields: [] });
    },
  ],
  [
    "metadata filters (table, operation, action, actor, period) combine",
    async (db, modules) => {
      await createAuditLogs(db);
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", table: "Product", operation: "INSERT", action: "Create", actor: "admin", source: "panel" });
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", table: "Product", operation: "UPDATE", action: "Update", actor: "ana (u-1)", source: "panel" });
      await insertEvent(db, { at: "2026-03-03T10:00:00Z", table: "Order", operation: "DELETE" });
      await insertEvent(db, { at: "2026-03-04T10:00:00Z", table: "Product", operation: "INSERT", action: "Duplicate", actor: "admin", source: "panel" });

      expect(await ids(modules, { table: "Product" })).toEqual([4, 2, 1]);
      expect(await ids(modules, { operation: "INSERT" })).toEqual([4, 1]);
      expect(await ids(modules, { action: "Duplicate" })).toEqual([4]);
      expect(await ids(modules, { actor: "admin" })).toEqual([4, 1]);
      expect(await ids(modules, { from: "2026-03-02T00:00:00Z", to: "2026-03-03T23:59:59Z" })).toEqual([3, 2]);
      // A bound with an offset is the same instant in UTC.
      expect(await ids(modules, { from: "2026-03-02T07:00:00-03:00" })).toEqual([4, 3, 2]);
      expect(await ids(modules, { table: "Product", operation: "INSERT", actor: "admin", from: "2026-03-02T00:00:00Z" })).toEqual([4]);
      // An external event keeps an unknown action, actor and source.
      expect((await list(modules, { table: "Order" })).events[0]).toMatchObject({ action: null, actor: null, source: null });
    },
  ],
  [
    "a record lookup finds its key inside bulk Detailed events and Summary events with keys; Summary without keys stays in the global log only",
    async (db, modules) => {
      await createAuditLogs(db);
      const records = (keys: string[]) => keys.map((id) => ({ key: { id }, after: { id: Number(id) } }));
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", affectedCount: 3, payload: { version: 1, fields: ["id"], records: records(["1", "42", "7"]) } });
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", captureMode: "Summary", affectedCount: 2, payload: { version: 1, fields: ["status"], records: [{ key: { id: "42" } }, { key: { id: "5" } }] } });
      await insertEvent(db, { at: "2026-03-03T10:00:00Z", captureMode: "Summary", affectedCount: 500, payload: { version: 1, fields: ["status", "role"] } });
      await insertEvent(db, { at: "2026-03-04T10:00:00Z", payload: { version: 1, fields: [], records: [{ key: { orderId: "42", line: "2" } }] }, table: "OrderItem" });

      expect(await ids(modules, { record: "42" })).toEqual([4, 2, 1]);
      expect(await ids(modules, { record: "42", table: "Product" })).toEqual([2, 1]);
      expect(await ids(modules, { record: "7" })).toEqual([1]);
      // Keys are compared as stored text, exactly.
      expect(await ids(modules, { record: "4" })).toEqual([]);
      expect(await ids(modules)).toEqual([4, 3, 2, 1]);
      expect((await list(modules)).events.find((event: any) => event.id === 3)).toMatchObject({ affectedCount: 500, captureMode: "Summary", fields: ["status", "role"] });
    },
  ],
  [
    "an event's detail pages its records, keeps captured nulls apart from uncaptured fields, and withholds credential values",
    async (db, modules) => {
      await createAuditLogs(db);
      const records = Array.from({ length: 60 }, (_, i) => ({ key: { id: String(i + 1) }, before: { status: "DRAFT", note: null }, after: { status: "SOLD", passwordHash: "x$secret" } }));
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", operation: "UPDATE", action: "Update", actor: "admin", source: "panel", affectedCount: 60, payload: { version: 1, fields: ["status", "note", "passwordHash"], records } });

      const first = await detail(modules, { id: 1, limit: 25 });
      expect(first.setup).toEqual({ state: "ready", capturedTables: [], capture: NOT_READ });
      expect(first.event).toMatchObject({ id: 1, affectedCount: 60, fields: ["status", "note", "passwordHash"], payloadError: null });
      expect(first.event.records.total).toBe(60);
      expect(first.event.records.items).toHaveLength(25);
      expect(first.event.records.items[0]).toEqual({ key: { id: "1" }, before: { status: "DRAFT", note: null }, after: { status: "SOLD" } });

      const last = await detail(modules, { id: 1, offset: 50, limit: 25 });
      expect(last.event.records).toMatchObject({ total: 60, offset: 50 });
      expect(last.event.records.items.map((record: any) => record.key.id)).toEqual(Array.from({ length: 10 }, (_, i) => String(i + 51)));
    },
  ],
  [
    "a Summary event without keys has no records; an unreadable payload keeps its metadata; an unknown id is no event",
    async (db, modules) => {
      await createAuditLogs(db);
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", captureMode: "Summary", affectedCount: 9, payload: { version: 1, fields: ["status"] } });
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", payload: { version: 7, columns: [] } });
      expect((await detail(modules, { id: 1 })).event).toMatchObject({ captureMode: "Summary", affectedCount: 9, fields: ["status"], records: null });
      expect((await detail(modules, { id: 2 })).event).toMatchObject({ id: 2, fields: null, records: null, payloadError: expect.any(String) });
      expect((await list(modules)).events[0]).toMatchObject({ id: 2, fields: null });
      expect(await detail(modules, { id: 99 })).toEqual({ setup: { state: "ready", capturedTables: [], capture: NOT_READ }, event: null });
    },
  ],
  [
    "a panel bulk change recorded by the triggers is listed once and read back through its detail",
    async (db, modules) => {
      await prepare(db);
      await modules.context.withAuditContext(db.db, { action: "Import", actor: "admin" }, async (trx: any) => {
        await trx.insertInto("Product").values(Array.from({ length: 300 }, (_, i) => ({ name: `Lamp ${i}` }))).execute();
      });
      const { events } = await list(modules, { action: "Import" });
      expect(events).toEqual([expect.objectContaining({ operation: "INSERT", affectedCount: 300, actor: "admin", source: "panel" })]);
      expect(await ids(modules, { record: "150" })).toEqual([events[0].id]);
      const page = await detail(modules, { id: events[0].id, offset: 100, limit: 2 });
      expect(page.event.records.items.map((record: any) => record.after.name)).toEqual(["Lamp 100", "Lamp 101"]);
    },
  ],
];
