/**
 * Regression (PR #27 audit): one malformed event hid the whole audit list. The list extracts each
 * event's changed fields, and a record lookup searches its record keys, in SQL, before the panel's
 * tolerant payload reader runs. A payload that isn't JSON (SQLite stores it as text; Prisma's
 * SQLite model has no json_valid check), or JSON whose records or keys have the wrong shape (any
 * database), made that SQL fail, and the list answered with an error.
 *
 * SQLite runs with the standard suite; PostgreSQL and MySQL are opt-in with the rest of
 * tests/audit-db (Docker): npm run test:audit-db
 */
import { auditLogSql } from "../../../src/shared/audit-log";
import { cleanupQueryModules, queryModules } from "../../helpers/audit-queries";
import { DIALECTS, Dialect, TestDatabase, freshDatabase, stopDatabases } from "../databases";

const ENABLED = process.env.npm_lifecycle_event === "test:audit-db" || process.env.ACARAJE_AUDIT_DB === "1";

jest.setTimeout(10 * 60 * 1000);

afterAll(() => {
  cleanupQueryModules();
  stopDatabases();
});

const q = (dialect: Dialect, name: string) => (dialect === "mysql" ? `\`${name}\`` : `"${name}"`);

async function insertPayload(db: TestDatabase, payload: string): Promise<void> {
  const columns = ["tableName", "operation", "captureMode", "affectedCount", "payload"].map((column) => q(db.dialect, column)).join(", ");
  const value = db.dialect === "postgresql" ? "?::jsonb" : "?";
  await db.query(`INSERT INTO ${q(db.dialect, "AuditLogs")} (${columns}) VALUES ('Product', 'UPDATE', 'Detailed', 1, ${value})`, [payload]);
}

const good = (id: string) => JSON.stringify({ version: 1, fields: ["status"], records: [{ key: { id }, before: { status: "A" }, after: { status: "B" } }] });

// Valid JSON in the wrong shape: records not an array, a record not an object, a key not an object.
const MISSHAPEN = [
  JSON.stringify({ version: 1, fields: ["status"], records: { id: "42" } }),
  JSON.stringify({ version: 1, fields: ["status"], records: ["42", "not json"] }),
  JSON.stringify({ version: 1, fields: ["status"], records: [{ key: "42" }] }),
  JSON.stringify({ version: 1, fields: "status" }),
];

describe.each(DIALECTS)("malformed payloads in the audit list on %s", (dialect) => {
  const run = dialect === "sqlite" || ENABLED ? test : test.skip;

  run("the list and record lookup skip over them; their detail is unavailable and their neighbours stay readable", async () => {
    const db = await freshDatabase(dialect);
    try {
      // SQLite as Prisma's model stores it: text, without the README SQL template's json_valid check.
      await db.exec(dialect === "sqlite" ? auditLogSql("sqlite").replace(` CHECK (json_valid("payload"))`, "") : auditLogSql(dialect));
      const payloads = [good("42"), ...MISSHAPEN, ...(dialect === "sqlite" ? ['{"version": 1, "fields": ["status"'] : []), good("42")];
      for (const payload of payloads) await insertPayload(db, payload);
      const last = payloads.length;

      const modules = queryModules(db);
      const list = (input: Record<string, unknown>) => modules.queries.listAuditEvents(modules.run, modules.queries.auditListInput.parse(input));
      const detail = (id: number) => modules.queries.readAuditEventDetail(modules.run, modules.queries.auditEventInput.parse({ id }));

      const all = await list({});
      expect(all.events.map((event: any) => event.id)).toEqual(Array.from({ length: last }, (_, i) => last - i));
      // A readable field list is still listed; an unreadable one is null.
      const fields = payloads.map((payload) => {
        try {
          const parsed = JSON.parse(payload).fields;
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      });
      expect(all.events.map((event: any) => event.fields)).toEqual(fields.reverse());
      expect((await list({ record: "42" })).events.map((event: any) => event.id)).toEqual([last, 1]);

      for (let id = 2; id < last; id++) expect((await detail(id)).event).toMatchObject({ id, records: null, payloadError: expect.any(String) });
      expect((await detail(1)).event).toMatchObject({ payloadError: null, records: { total: 1, items: [{ key: { id: "42" } }] } });
      expect((await detail(last)).event).toMatchObject({ payloadError: null, records: { total: 1 } });
    } finally {
      await db.close();
    }
  });
});
