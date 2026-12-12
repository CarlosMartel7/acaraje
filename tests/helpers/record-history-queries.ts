import { createAuditLogs, insertEvent, type QueryModules } from "./audit-queries";
import { DETAILED, deleteProducts, insertProduct, prepare, updateProducts } from "./audit-capture";
import type { TestDatabase } from "../audit-db/databases";

// Record History's query (readRecordHistory in templates/lib/audit/queries.ts), written once and
// run on every database: tests/record-history-queries.test.ts on SQLite, tests/audit-db on
// PostgreSQL, MySQL and SQLite.

const PRODUCT_42 = { table: "Product", key: { id: "42" } };

const history = (modules: QueryModules, identity = PRODUCT_42, page: { cursor?: number; limit?: number } = {}) =>
  modules.queries.readRecordHistory(modules.run, identity, { limit: 20, ...page });
const ids = async (modules: QueryModules, identity = PRODUCT_42, page: { cursor?: number; limit?: number } = {}) =>
  (await history(modules, identity, page)).events.map((event: any) => event.id);

// Every page of a history, following nextCursor.
async function allPages(modules: QueryModules, limit: number, identity = PRODUCT_42): Promise<number[][]> {
  const pages: number[][] = [];
  let cursor: number | undefined;
  do {
    const page = await history(modules, identity, { cursor, limit });
    pages.push(page.events.map((event: any) => event.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return pages;
}

export type RecordHistoryScenario = [name: string, run: (db: TestDatabase, modules: QueryModules) => Promise<void>];

export const RECORD_HISTORY_SCENARIOS: RecordHistoryScenario[] = [
  [
    "without a compatible AuditLogs table the history reports the setup and holds no events",
    async (db, modules) => {
      expect(await history(modules)).toEqual({ setup: { state: "unconfigured" }, identity: PRODUCT_42, events: [], nextCursor: null, previousRecord: null });
      await db.exec(`CREATE TABLE ${db.dialect === "mysql" ? "`AuditLogs`" : '"AuditLogs"'} (id INTEGER PRIMARY KEY)`);
      expect((await history(modules)).setup).toMatchObject({ state: "incompatible" });
    },
  ],
  [
    "only the record's own events, from its own table, with exactly its key",
    async (db, modules) => {
      await createAuditLogs(db);
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", payload: { version: 1, fields: ["name"], records: [{ key: { id: "42" }, after: { name: "Lamp" } }] } });
      // Another record, another table with the same key, a composite key holding "42", and "420".
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", payload: { version: 1, fields: ["name"], records: [{ key: { id: "7" }, after: { name: "Desk" } }] } });
      await insertEvent(db, { at: "2026-03-03T10:00:00Z", table: "Order", payload: { version: 1, fields: ["total"], records: [{ key: { id: "42" }, after: { total: 3 } }] } });
      await insertEvent(db, { at: "2026-03-04T10:00:00Z", payload: { version: 1, fields: [], records: [{ key: { id: "42", line: "1" } }] } });
      await insertEvent(db, { at: "2026-03-05T10:00:00Z", payload: { version: 1, fields: ["name"], records: [{ key: { id: "420" }, after: { name: "Chair" } }] } });
      // A Summary event without keys stays in the global log.
      await insertEvent(db, { at: "2026-03-07T10:00:00Z", captureMode: "Summary", affectedCount: 900, payload: { version: 1, fields: ["status"] } });

      expect(await ids(modules)).toEqual([1]);
      const [created] = (await history(modules)).events;
      expect(created).toMatchObject({ id: 1, operation: "INSERT", fields: ["name"], changes: [{ after: { name: "Lamp" } }], batchFields: null, keyChangedFrom: null, payloadError: null });
    },
  ],
  [
    "a Detailed bulk event returns only the record's changes; a Summary event with its key shows participation and the batch's fields",
    async (db, modules) => {
      await createAuditLogs(db);
      const records: { key: { id: string }; before: Record<string, unknown>; after: Record<string, unknown> }[] = ["41", "42", "43"].map((id) => ({ key: { id }, before: { status: "DRAFT", price: id }, after: { status: "SOLD", price: id + "0" } }));
      // Record 42's own change touches only status; the batch also changed price.
      records[1] = { key: { id: "42" }, before: { status: "DRAFT" }, after: { status: "SOLD" } };
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", operation: "UPDATE", affectedCount: 3, payload: { version: 1, fields: ["status", "price"], records } });
      await insertEvent(db, {
        at: "2026-03-02T10:00:00Z",
        operation: "UPDATE",
        captureMode: "Summary",
        affectedCount: 2,
        payload: { version: 1, fields: ["stock", "passwordHash"], records: [{ key: { id: "42" } }, { key: { id: "9" } }] },
      });

      const { events } = await history(modules);
      expect(events.map((event: any) => event.id)).toEqual([2, 1]);
      expect(events[0]).toMatchObject({ captureMode: "Summary", affectedCount: 2, fields: [], changes: [], batchFields: ["stock"] });
      expect(events[1]).toMatchObject({ captureMode: "Detailed", affectedCount: 3, fields: ["status"], changes: [{ before: { status: "DRAFT" }, after: { status: "SOLD" } }], batchFields: null });
      expect(JSON.stringify(events)).not.toMatch(/"41"|"43"|410|430|passwordHash/);
    },
  ],
  [
    "captured nulls stay apart from uncaptured fields; credential values and names are withheld; recorded names are kept",
    async (db, modules) => {
      await createAuditLogs(db);
      await insertEvent(db, {
        at: "2026-03-01T10:00:00Z",
        operation: "UPDATE",
        payload: { version: 1, fields: ["note", "apiToken", "legacyName"], records: [{ key: { id: "42" }, before: { note: "x", apiToken: "t-1", legacyName: "old" }, after: { note: null, apiToken: "t-2", legacyName: "new" } }] },
      });
      // An update of unmonitored columns only: recorded, nothing captured.
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", operation: "UPDATE", payload: { version: 1, fields: [], records: [{ key: { id: "42" }, before: {}, after: {} }] } });
      // A payload in an unknown version still matches its key and keeps its metadata.
      await insertEvent(db, { at: "2026-03-03T10:00:00Z", operation: "UPDATE", payload: { version: 9, fields: ["note"], records: [{ key: { id: "42" } }] } });

      const { events } = await history(modules);
      expect(events.map((event: any) => event.id)).toEqual([3, 2, 1]);
      expect(events[0]).toMatchObject({ fields: [], changes: [], payloadError: expect.any(String) });
      expect(events[1]).toMatchObject({ fields: [], changes: [{ before: {}, after: {} }], payloadError: null });
      expect(events[2].fields).toEqual(["note", "legacyName"]);
      expect(events[2].changes).toEqual([{ before: { note: "x", legacyName: "old" }, after: { note: null, legacyName: "new" } }]);
    },
  ],
  [
    "newest first with the event id breaking ties, and paging visits each event exactly once",
    async (db, modules) => {
      await createAuditLogs(db);
      const mine = { version: 1, fields: [], records: [{ key: { id: "42" }, before: {}, after: {} }] };
      const other = { version: 1, fields: [], records: [{ key: { id: "1" }, before: {}, after: {} }] };
      // ids 1..7; 2, 3, 4 and 6 share an instant, 5 belongs to another record.
      const rows = [
        ["2026-03-01T10:00:00Z", mine],
        ["2026-03-02T10:00:00Z", mine],
        ["2026-03-02T10:00:00Z", mine],
        ["2026-03-02T10:00:00Z", mine],
        ["2026-03-02T10:00:00Z", other],
        ["2026-03-02T10:00:00Z", mine],
        ["2026-03-01T09:00:00Z", mine],
      ] as const;
      for (const [at, payload] of rows) await insertEvent(db, { at, operation: "UPDATE", payload });

      expect(await ids(modules)).toEqual([6, 4, 3, 2, 1, 7]);
      expect(await allPages(modules, 2)).toEqual([[6, 4], [3, 2], [1, 7]]);
      expect(await allPages(modules, 4)).toEqual([[6, 4, 3, 2], [1, 7]]);
    },
  ],
  [
    "a deleted and reused key: the new record's history starts at its creation, leaving the earlier record out",
    async (db, modules) => {
      await createAuditLogs(db);
      const key = { id: "42" };
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", operation: "INSERT", payload: { version: 1, fields: ["name"], records: [{ key, after: { name: "Old lamp" } }] } });
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", operation: "DELETE", affectedCount: 2, payload: { version: 1, fields: ["name"], records: [{ key: { id: "1" }, before: { name: "x" } }, { key, before: { name: "Old lamp" } }] } });
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", operation: "INSERT", payload: { version: 1, fields: ["name"], records: [{ key, after: { name: "New lamp" } }] } });
      await insertEvent(db, { at: "2026-03-03T10:00:00Z", operation: "UPDATE", payload: { version: 1, fields: ["name"], records: [{ key, before: { name: "New lamp" }, after: { name: "Lamp" } }] } });

      const result = await history(modules);
      expect(result.events.map((event: any) => event.id)).toEqual([4, 3]);
      // The re-creation is newer than the deletion (same instant, higher id), so it is the start.
      expect(result.previousRecord).toEqual({ eventId: 3, occurredAt: "2026-03-02T10:00:00.000Z", boundary: "creation" });
      expect(await allPages(modules, 1)).toEqual([[4], [3]]);
    },
  ],
  [
    "a changed key is disclosed on the event that changed it; older events stay under the old key",
    async (db, modules) => {
      await createAuditLogs(db);
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", operation: "INSERT", payload: { version: 1, fields: ["id", "name"], records: [{ key: { id: "7" }, after: { id: 7, name: "Lamp" } }] } });
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", operation: "UPDATE", payload: { version: 1, fields: ["id"], records: [{ key: { id: "42" }, before: { id: 7 }, after: { id: 42 } }] } });

      const { events } = await history(modules);
      expect(events.map((event: any) => event.id)).toEqual([2]);
      expect(events[0]).toMatchObject({ keyChangedFrom: "7", fields: ["id"] });
    },
  ],
  [
    "changes recorded by the capture triggers read back as the record's history",
    async (db, modules) => {
      await prepare(db, DETAILED);
      await insertProduct(db, { name: "Lamp", status: "DRAFT", price: "19.90", stock: 4, passwordHash: "secret-hash" });
      await insertProduct(db, { name: "Desk", status: "DRAFT", price: "99.00", stock: 1, passwordHash: "secret-hash" });
      await updateProducts(db, { status: "SOLD" });
      await updateProducts(db, { name: "Floor lamp" }, `${db.dialect === "mysql" ? "`id`" : '"id"'} = 1`);
      await deleteProducts(db, `${db.dialect === "mysql" ? "`id`" : '"id"'} = 2`);

      const { events } = await history(modules, { table: "Product", key: { id: "1" } });
      expect(events.map((event: any) => event.operation)).toEqual(["UPDATE", "UPDATE", "INSERT"]);
      expect(events[0].changes).toEqual([{ before: { name: "Lamp" }, after: { name: "Floor lamp" } }]);
      expect(events[1].changes).toEqual([{ before: { status: "DRAFT" }, after: { status: "SOLD" } }]);
      expect(events[2].changes[0].after).toMatchObject({ name: "Lamp", status: "DRAFT" });
      expect(JSON.stringify(events)).not.toMatch(/secret-hash|Desk/);
      // Record 2 was deleted: its own deletion is the newest DELETE, so its page shows nothing after it.
      expect((await history(modules, { table: "Product", key: { id: "2" } })).previousRecord).toMatchObject({ eventId: expect.any(Number) });
    },
  ],
];
