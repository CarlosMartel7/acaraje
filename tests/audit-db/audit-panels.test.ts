/**
 * Audit Logs end to end in generated panels, on real databases: PostgreSQL, MySQL and SQLite, each
 * with Prisma and pure SQL (Kysely), each through REST and tRPC. Opt-in like the rest of
 * tests/audit-db (Docker, and the Prisma CLI and client generated panels use, from the network):
 *
 *   npm run test:audit-db
 *
 * Every panel starts from its database's README AuditLogs template (the SQL as written, the
 * Prisma model through `prisma db push`) and capture triggers from the panel's lib/audit/triggers.ts. The
 * panel's own handlers run: writes, both duplication flows, bulk deletes, and the audit list and
 * detail, against a client with a single connection so connection reuse is exercised; then a
 * record's history through Record History's endpoint; then two accounts write at once over a
 * pool, and each event must name its own account.
 */
import { cleanupProjects } from "../helpers/generated-project";
import { TEST_ACTOR } from "../helpers/generated-module";
import { ApiLayer } from "../../src/shared/api-layer";
import { DIALECTS, Dialect, stopDatabases } from "./databases";
import { DETAILED, Orm, PanelRig, ok, openPanelRig, q } from "./panel-rig";

const ENABLED = process.env.npm_lifecycle_event === "test:audit-db" || process.env.ACARAJE_AUDIT_DB === "1";
const suite = ENABLED ? describe : describe.skip;

jest.setTimeout(10 * 60 * 1000);

afterAll(() => {
  stopDatabases();
  cleanupProjects();
});

// Makes the panel's grouped event fail to record, as a full disk or a broken audit table would.
const REFUSE_AUDIT: Record<Dialect, { create: string[]; drop: string }> = {
  postgresql: {
    create: [
      `CREATE FUNCTION refuse_audit() RETURNS trigger AS $$ BEGIN IF NEW."affectedCount" > 0 AND NEW."source" = 'panel' THEN RAISE EXCEPTION 'audit refused'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`,
      `CREATE TRIGGER refuse_audit BEFORE INSERT ON "AuditLogs" FOR EACH ROW EXECUTE FUNCTION refuse_audit()`,
    ],
    drop: `DROP TRIGGER refuse_audit ON "AuditLogs"`,
  },
  mysql: {
    create: [
      "CREATE TRIGGER refuse_audit BEFORE INSERT ON `AuditLogs` FOR EACH ROW BEGIN IF NEW.affectedCount > 0 AND NEW.source = 'panel' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit refused'; END IF; END",
    ],
    drop: "DROP TRIGGER refuse_audit",
  },
  sqlite: {
    create: [`CREATE TRIGGER refuse_audit BEFORE INSERT ON "AuditLogs" WHEN NEW."affectedCount" > 0 AND NEW."source" = 'panel' BEGIN SELECT RAISE(ABORT, 'audit refused'); END`],
    drop: "DROP TRIGGER refuse_audit",
  },
};

suite("Audit Logs in generated panels on real databases", () => {
  const listEvents = async (panel: PanelRig["panel"], filters: Record<string, string> = {}) => ok(await panel.auditRead("list", { limit: "100", ...filters }));
  // Every event matching `filters`, following the list's cursor page by page.
  const everyEvent = async (panel: PanelRig["panel"], filters: Record<string, string> = {}) => {
    const events: any[] = [];
    let cursor: string | undefined;
    do {
      const page = await listEvents(panel, { ...filters, ...(cursor ? { cursor } : {}) });
      events.push(...page.events);
      cursor = page.nextCursor === null ? undefined : String(page.nextCursor);
    } while (cursor);
    return events;
  };

  describe.each(DIALECTS)("%s", (dialect) => {
    describe.each([
      ["prisma", "rest"],
      ["prisma", "trpc"],
      ["pure-sql", "rest"],
      ["pure-sql", "trpc"],
    ] as [Orm, ApiLayer][])("%s + %s", (orm, api) => {
      test("captures, attributes, groups and shows changes, and rolls a change back when its event can't be recorded", async () => {
        const rig = await openPanelRig(dialect, orm, api, 1);
        const { database, panel } = rig;
        const t = q(dialect, "Product");
        const idsWhere = async (condition: string) =>
          (await database.query(`SELECT ${q(dialect, "id")} AS ${q(dialect, "id")} FROM ${t} WHERE ${condition} ORDER BY ${q(dialect, "id")}`)).map((row) => Number(row.id));
        const insertExternally = async (names: string[]) =>
          database.query(`INSERT INTO ${t} (${q(dialect, "name")}) VALUES ${names.map(() => "(?)").join(", ")}`, names);
        const list = (filters?: Record<string, string>) => listEvents(panel, filters);
        const allEvents = (filters?: Record<string, string>) => everyEvent(panel, filters);
        try {
          expect((await list()).setup).toEqual({ state: "ready", capturedTables: ["Product"], capture: { status: "verified", inspectedAt: "2026-12-11T10:00:00.000Z", tables: ["Product"] } });

          // Ordinary panel writes, then a write from outside the panel, then one on the panel's own
          // connection right after a panel transaction used it.
          ok(await panel.create({ name: "Lamp", status: "DRAFT" }));
          const [lamp] = await idsWhere(`${q(dialect, "name")} = 'Lamp'`);
          ok(await panel.update(lamp, { status: "SOLD" }));
          await insertExternally(["Desk"]);
          await rig.writeOnPanelConnection(`UPDATE ${t} SET ${q(dialect, "status")} = 'RESERVED' WHERE ${q(dialect, "name")} = 'Desk'`);

          // Both duplication flows: direct (2 copies) and Edit before (1 copy with edited values).
          ok(await panel.duplicate(lamp, 2));
          ok(await panel.duplicate(lamp, 1, { name: "Lamp (blue)", status: "DRAFT" }));

          // Hundreds of records added from outside the panel, then deleted by the panel in one request.
          await insertExternally(Array.from({ length: 300 }, (_, i) => `Bulk ${i}`));
          const bulk = await idsWhere(`${q(dialect, "name")} LIKE 'Bulk %'`);
          ok(await panel.removeMany(bulk));

          const events = await allEvents({ table: "Product" });
          const panelEvents = events.filter((event: any) => event.source === "panel").map((event: any) => [event.operation, event.action, event.actor, event.affectedCount]);
          expect(panelEvents).toEqual([
            ["DELETE", "Delete", TEST_ACTOR, 300],
            ["INSERT", "Duplicate", TEST_ACTOR, 1],
            ["INSERT", "Duplicate", TEST_ACTOR, 2],
            ["UPDATE", "Update", TEST_ACTOR, 1],
            ["INSERT", "Create", TEST_ACTOR, 1],
          ]);
          // External changes, the one on the reused connection included, keep the observed operation
          // and an unknown action, actor and source; the 300 inserts are one event each.
          const external = events.filter((event: any) => event.source === null);
          expect(external).toHaveLength(302);
          expect(external.every((event: any) => event.action === null && event.actor === null && event.affectedCount === 1)).toBe(true);
          expect(external.find((event: any) => event.operation === "UPDATE")).toBeDefined();

          // The bulk event's detail, a page at a time; a record lookup finds it by any of its keys.
          const bulkEvent = events.find((event: any) => event.action === "Delete");
          const page = ok(await panel.auditRead("event", { id: String(bulkEvent.id), offset: "290", limit: "25" }));
          expect(page.event.records.total).toBe(300);
          expect(page.event.records.items.map((record: any) => record.before.name)).toEqual(Array.from({ length: 10 }, (_, i) => `Bulk ${290 + i}`));
          expect((await list({ record: String(bulk[150]) })).events.map((event: any) => event.id)).toContain(bulkEvent.id);
          expect((await list({ action: "Duplicate" })).events.map((event: any) => event.affectedCount)).toEqual([1, 2]);

          // Summary with keys: found by record; Summary without keys: in the global log only.
          await rig.setCapture({ ...DETAILED, mode: "Summary", summaryKeys: true });
          await insertExternally(["Keyed 1", "Keyed 2"]);
          const keyed = await idsWhere(`${q(dialect, "name")} LIKE 'Keyed %'`);
          ok(await panel.removeMany(keyed));
          await rig.setCapture({ ...DETAILED, mode: "Summary", summaryKeys: false });
          await insertExternally(["Unkeyed 1", "Unkeyed 2"]);
          const unkeyed = await idsWhere(`${q(dialect, "name")} LIKE 'Unkeyed %'`);
          ok(await panel.removeMany(unkeyed));
          const summaries = (await list({ action: "Delete" })).events.filter((event: any) => event.captureMode === "Summary");
          expect(summaries.map((event: any) => event.affectedCount)).toEqual([2, 2]);
          const [unkeyedEvent, keyedEvent] = summaries;
          // With keys, the record's outside insert is found too; without them, nothing is.
          const keyedHistory = (await list({ record: String(keyed[0]) })).events;
          expect(keyedHistory.map((event: any) => [event.operation, event.source])).toEqual([
            ["DELETE", "panel"],
            ["INSERT", null],
          ]);
          expect(keyedHistory[0].id).toBe(keyedEvent.id);
          expect((await list({ record: String(unkeyed[0]) })).events).toEqual([]);
          // Its detail keeps the summary (count and monitored fields) but has no records to show.
          expect(ok(await panel.auditRead("event", { id: String(unkeyedEvent.id) })).event).toMatchObject({ affectedCount: 2, records: null });
          await rig.setCapture(DETAILED);

          // Reads need a session.
          panel.session.signedIn = false;
          expect((await panel.auditRead("list", {})).status).toBe(401);
          expect((await panel.auditRead("event", { id: String(bulkEvent.id) })).status).toBe(401);
          panel.session.signedIn = true;

          // An event that can't be recorded rolls its change back; the retry records only what commits.
          const before = (await allEvents()).length;
          for (const statement of REFUSE_AUDIT[dialect].create) await database.exec(statement);
          expect((await panel.remove(lamp)).status).toBe(500);
          expect(await idsWhere(`${q(dialect, "id")} = ${lamp}`)).toEqual([lamp]);
          expect((await allEvents()).length).toBe(before);
          await database.exec(REFUSE_AUDIT[dialect].drop);
          ok(await panel.remove(lamp));
          expect(await idsWhere(`${q(dialect, "id")} = ${lamp}`)).toEqual([]);
          const [latest] = (await list()).events;
          expect(latest).toMatchObject({ operation: "DELETE", action: "Delete", actor: TEST_ACTOR, affectedCount: 1 });
          expect((await allEvents()).length).toBe(before + 1);
        } finally {
          await rig.close();
        }
      });

      test("shows a record's history: only its own changes, Summary participation, paging, refresh after save, links and access", async () => {
        const rig = await openPanelRig(dialect, orm, api, 1);
        const { database, panel } = rig;
        const t = q(dialect, "Product");
        const idsWhere = async (condition: string) =>
          (await database.query(`SELECT ${q(dialect, "id")} AS ${q(dialect, "id")} FROM ${t} WHERE ${condition} ORDER BY ${q(dialect, "id")}`)).map((row) => Number(row.id));
        const history = async (id: number | string, extra: Record<string, string> = {}) => ok(await panel.history({ model: "Product", id: String(id), ...extra }));
        try {
          ok(await panel.create({ name: "Lamp", status: "DRAFT" }));
          const [lamp] = await idsWhere(`${q(dialect, "name")} = 'Lamp'`);
          ok(await panel.create({ name: "Desk", status: "DRAFT" }));
          const [desk] = await idsWhere(`${q(dialect, "name")} = 'Desk'`);
          expect((await history(lamp)).events.map((event: any) => event.operation)).toEqual(["INSERT"]);

          // A save shows up at the top of the next read, with the record's own before and after.
          ok(await panel.update(lamp, { status: "SOLD" }));
          const saved = await history(lamp);
          expect(saved).toMatchObject({ setup: { state: "ready", capturedTables: ["Product"] }, identity: { table: "Product", key: { id: String(lamp) } }, unidentifiable: null });
          expect(saved.events[0]).toMatchObject({ operation: "UPDATE", action: "Update", actor: TEST_ACTOR, source: "panel", fields: ["status"], changes: [{ before: { status: "DRAFT" }, after: { status: "SOLD" } }] });

          // A Detailed bulk event (two copies in one INSERT): each copy's history holds only its values.
          ok(await panel.duplicate(lamp, 2));
          const copies = await idsWhere(`${q(dialect, "name")} = 'Lamp' AND ${q(dialect, "id")} <> ${lamp}`);
          expect(copies).toHaveLength(2);
          for (const copy of copies) {
            const [created] = (await history(copy)).events;
            expect(created).toMatchObject({ operation: "INSERT", action: "Duplicate", affectedCount: 2 });
            expect(created.changes).toEqual([{ after: expect.objectContaining({ id: copy, name: "Lamp" }) }]);
          }

          // A Summary event with keys: participation and the batch's fields, no values.
          await rig.setCapture({ ...DETAILED, mode: "Summary", summaryKeys: true });
          ok(await panel.update(desk, { status: "RESERVED" }));
          // Without keys: in the global log only.
          await rig.setCapture({ ...DETAILED, mode: "Summary", summaryKeys: false });
          ok(await panel.update(desk, { status: "SOLD" }));
          await rig.setCapture(DETAILED);
          const deskEvents = (await history(desk)).events;
          expect(deskEvents.map((event: any) => [event.operation, event.captureMode])).toEqual([
            ["UPDATE", "Summary"],
            ["INSERT", "Detailed"],
          ]);
          expect(deskEvents[0]).toMatchObject({ changes: [], fields: [], batchFields: ["status"] });

          // Paging with the returned cursor visits each event once, in order.
          for (let i = 0; i < 3; i++) await database.query(`UPDATE ${t} SET ${q(dialect, "name")} = ? WHERE ${q(dialect, "id")} = ?`, [`Lamp ${i}`, lamp]);
          const everything = (await history(lamp)).events.map((event: any) => event.id);
          expect(everything).toHaveLength(5);
          const paged: number[] = [];
          let cursor: string | undefined;
          do {
            const page = await history(lamp, { limit: "2", ...(cursor ? { cursor } : {}) });
            paged.push(...page.events.map((event: any) => event.id));
            cursor = page.nextCursor === null ? undefined : String(page.nextCursor);
          } while (cursor);
          expect(paged).toEqual(everything);

          // Each event links to its own, separately protected, detail.
          const linked = ok(await panel.auditRead("event", { id: String(everything[0]) })).event;
          expect(linked).toMatchObject({ id: everything[0], tableName: "Product" });

          // A deleted record's events stay in the global log; a reused key starts a new history.
          ok(await panel.remove(copies[0]));
          expect((await listEvents(panel, { table: "Product", record: String(copies[0]) })).events.map((event: any) => event.operation)).toEqual(["DELETE", "INSERT"]);
          await database.query(`INSERT INTO ${t} (${q(dialect, "id")}, ${q(dialect, "name")}) VALUES (?, ?)`, [copies[0], "Reused"]);
          const reused = await history(copies[0]);
          expect(reused.events.map((event: any) => event.operation)).toEqual(["INSERT"]);
          expect(reused.previousRecord).toMatchObject({ eventId: expect.any(Number) });

          // Only the panel's models and valid ids, and only for a signed-in session.
          expect((await panel.history({ model: "AuditLogs", id: "1" })).status).toBe(404);
          expect((await panel.history({ model: "Product", id: "lamp" })).status).toBe(400);
          panel.session.signedIn = false;
          expect((await panel.history({ model: "Product", id: String(lamp) })).status).toBe(401);
          expect((await panel.auditRead("event", { id: String(everything[0]) })).status).toBe(401);
          panel.session.signedIn = true;
        } finally {
          await rig.close();
        }
      });

      test("attributes concurrent changes by different accounts each to its own account", async () => {
        const rig = await openPanelRig(dialect, orm, api, 4);
        const { database, panel } = rig;
        const accounts = ["alice", "bob"];
        const t = q(dialect, "Product");
        try {
          // Both accounts create records at once, then bulk delete their own at once, each request
          // in its own transaction on the pool's connections.
          await Promise.all(accounts.flatMap((account) => Array.from({ length: 6 }, (_, i) => panel.as(account, async () => ok(await panel.create({ name: `${account} ${i}` }))))));
          const idsOf = async (account: string) =>
            (await database.query(`SELECT ${q(dialect, "id")} AS ${q(dialect, "id")} FROM ${t} WHERE ${q(dialect, "name")} LIKE ?`, [`${account} %`])).map((row) => Number(row.id));
          const owned = Object.fromEntries(await Promise.all(accounts.map(async (account) => [account, await idsOf(account)] as const)));
          await Promise.all(accounts.map((account) => panel.as(account, async () => ok(await panel.removeMany(owned[account])))));

          // Every event names the account whose request made it, and holds only that account's records.
          const events = await everyEvent(panel);
          expect(events.map((event: any) => [event.operation, event.actor]).sort()).toEqual(
            [...accounts.flatMap((account) => [...Array(6).fill(["INSERT", account]), ["DELETE", account]])].sort(),
          );
          for (const event of events) {
            const detail = ok(await panel.auditRead("event", { id: String(event.id) })).event;
            const names = detail.records.items.map((record: any) => (record.after ?? record.before).name);
            expect({ actor: event.actor, names }).toEqual({ actor: event.actor, names: names.map(() => expect.stringMatching(new RegExp(`^${event.actor} `))) });
            expect(detail.records.total).toBe(event.operation === "DELETE" ? 6 : 1);
          }
        } finally {
          await rig.close();
        }
      });
    });
  });
});
