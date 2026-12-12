/**
 * Regression (PR #33 audit): a new record could inherit another record's timeline. Record History
 * only cut older events off at the key's newest DELETE, but a record whose key is changed leaves
 * no DELETE behind: its earlier events stay stored under the old key. When a new record later took
 * that key, its history began with the moved record's creation.
 *
 * A record's history now starts at its own beginning: the newest creation of the key, or the
 * update that moved a record into it, unless the key was deleted after that. Older events stay in
 * the global log.
 *
 * SQLite runs with the standard suite; PostgreSQL and MySQL are opt-in with the rest of
 * tests/audit-db (Docker): npm run test:audit-db
 */
import { cleanupQueryModules, createAuditLogs, insertEvent, queryModules, type QueryModules } from "../../helpers/audit-queries";
import { DETAILED, insertProduct, prepare, updateProducts } from "../../helpers/audit-capture";
import { DIALECTS, freshDatabase, stopDatabases, type TestDatabase } from "../databases";

const ENABLED = process.env.npm_lifecycle_event === "test:audit-db" || process.env.ACARAJE_AUDIT_DB === "1";

jest.setTimeout(10 * 60 * 1000);

afterAll(() => {
  cleanupQueryModules();
  stopDatabases();
});

const history = (modules: QueryModules, id: string, page: { cursor?: number; limit?: number } = {}) =>
  modules.queries.readRecordHistory(modules.run, { table: "Product", key: { id } }, { limit: 20, ...page });

// Every page of a history, following nextCursor.
async function allPages(modules: QueryModules, id: string, limit: number): Promise<number[][]> {
  const pages: number[][] = [];
  let cursor: number | undefined;
  do {
    const page = await history(modules, id, { cursor, limit });
    pages.push(page.events.map((event: any) => event.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return pages;
}

const record = (id: string, sides: Record<string, unknown>) => ({ version: 1, fields: Object.keys({ ...(sides.before as object), ...(sides.after as object) }), records: [{ key: { id }, ...sides }] });

async function withDatabase(dialect: (typeof DIALECTS)[number], run: (db: TestDatabase, modules: QueryModules) => Promise<void>) {
  const db = await freshDatabase(dialect);
  try {
    await run(db, queryModules(db));
  } finally {
    await db.close();
  }
}

describe.each(DIALECTS)("a key freed by a move, on %s", (dialect) => {
  const run = dialect === "sqlite" || ENABLED ? test : test.skip;

  run("a new record that takes the key starts its history at its own creation, across pages", async () => {
    await withDatabase(dialect, async (db, modules) => {
      await createAuditLogs(db);
      // 1: the lamp is created as 7. 2: it moves to 42 (stored under 42). 3, 4: a desk takes 7.
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", operation: "INSERT", payload: record("7", { after: { id: 7, name: "Lamp" } }) });
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", operation: "UPDATE", payload: record("42", { before: { id: 7 }, after: { id: 42 } }) });
      await insertEvent(db, { at: "2026-03-03T10:00:00Z", operation: "INSERT", payload: record("7", { after: { id: 7, name: "Desk" } }) });
      await insertEvent(db, { at: "2026-03-04T10:00:00Z", operation: "UPDATE", payload: record("7", { before: { name: "Desk" }, after: { name: "Oak desk" } }) });

      const desk = await history(modules, "7");
      expect(desk.events.map((event: any) => event.id)).toEqual([4, 3]);
      expect(desk.previousRecord).toEqual({ eventId: 3, occurredAt: "2026-03-03T10:00:00.000Z", boundary: "creation" });
      expect(await allPages(modules, "7", 1)).toEqual([[4], [3]]);
      // The lamp's creation stays in the global log, under the key it had then.
      const global = await modules.queries.listAuditEvents(modules.run, modules.queries.auditListInput.parse({ table: "Product", record: "7" }));
      expect(global.events.map((event: any) => event.id)).toEqual([4, 3, 1]);

      // The lamp's own history: the move that gave it 42, marked with the key it had before.
      const lamp = await history(modules, "42");
      expect(lamp.events.map((event: any) => [event.id, event.keyChangedFrom])).toEqual([[2, "7"]]);
      expect(lamp.previousRecord).toBeNull();
    });
  });

  run("a record moved into a key starts its history at that move, not at the key's earlier owner", async () => {
    await withDatabase(dialect, async (db, modules) => {
      await createAuditLogs(db);
      // 1: a chair is created as 42. 2: it moves to 99. 3: the lamp moves from 7 into 42. 4: the lamp is edited.
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", operation: "INSERT", payload: record("42", { after: { id: 42, name: "Chair" } }) });
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", operation: "UPDATE", payload: record("99", { before: { id: 42 }, after: { id: 99 } }) });
      await insertEvent(db, { at: "2026-03-03T10:00:00Z", operation: "UPDATE", payload: record("42", { before: { id: 7 }, after: { id: 42 } }) });
      await insertEvent(db, { at: "2026-03-03T10:00:00Z", operation: "UPDATE", payload: record("42", { before: { name: "Lamp" }, after: { name: "Floor lamp" } }) });

      const lamp = await history(modules, "42");
      expect(lamp.events.map((event: any) => event.id)).toEqual([4, 3]);
      expect(lamp.previousRecord).toEqual({ eventId: 3, occurredAt: "2026-03-03T10:00:00.000Z", boundary: "key-change" });
      expect(await allPages(modules, "42", 1)).toEqual([[4], [3]]);
    });
  });

  run("a deletion after the newest creation still ends the earlier record's history", async () => {
    await withDatabase(dialect, async (db, modules) => {
      await createAuditLogs(db);
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", operation: "INSERT", payload: record("7", { after: { id: 7 } }) });
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", operation: "DELETE", payload: record("7", { before: { id: 7 } }) });
      // The key is used again without a captured creation (INSERT not monitored then).
      await insertEvent(db, { at: "2026-03-03T10:00:00Z", operation: "UPDATE", payload: record("7", { before: { name: "a" }, after: { name: "b" } }) });

      const result = await history(modules, "7");
      expect(result.events.map((event: any) => event.id)).toEqual([3]);
      expect(result.previousRecord).toEqual({ eventId: 2, occurredAt: "2026-03-02T10:00:00.000Z", boundary: "deletion" });
    });
  });

  run("a record's first creation, with nothing before it, discloses no earlier record", async () => {
    await withDatabase(dialect, async (db, modules) => {
      await createAuditLogs(db);
      await insertEvent(db, { at: "2026-03-01T10:00:00Z", operation: "INSERT", payload: record("7", { after: { id: 7 } }) });
      await insertEvent(db, { at: "2026-03-02T10:00:00Z", operation: "UPDATE", payload: record("7", { before: { name: "a" }, after: { name: "b" } }) });
      const result = await history(modules, "7");
      expect(result.events.map((event: any) => event.id)).toEqual([2, 1]);
      expect(result.previousRecord).toBeNull();
    });
  });

  run("changes recorded by the capture triggers: a key freed by a move and taken by a new record", async () => {
    await withDatabase(dialect, async (db, modules) => {
      await prepare(db, DETAILED);
      const id = dialect === "mysql" ? "`id`" : '"id"';
      await insertProduct(db, { name: "Lamp", status: "DRAFT" });
      await updateProducts(db, { id: 42 }, `${id} = 1`);
      await insertProduct(db, { id: 1, name: "Desk", status: "DRAFT" });

      const desk = await history(modules, "1");
      expect(desk.events.map((event: any) => event.changes[0].after?.name)).toEqual(["Desk"]);
      expect(desk.previousRecord).toMatchObject({ boundary: "creation" });
      const lamp = await history(modules, "42");
      expect(lamp.events.map((event: any) => [event.operation, event.keyChangedFrom])).toEqual([["UPDATE", "1"]]);
    });
  });
});
