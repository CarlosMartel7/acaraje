/**
 * Regression (PR #27 audit): Audit Logs reported capture as ready as soon as a compatible AuditLogs
 * table existed, before any capture trigger was installed, so a log that recorded nothing looked
 * set up. The setup now tells a compatible table apart from active capture: it lists the tables
 * that have Audit Logs capture triggers, from the trigger catalog the panel recorded (see
 * tests/regressions/audit-captured-tables-by-marker.test.ts).
 *
 * SQLite runs with the standard suite; PostgreSQL and MySQL are opt-in with the rest of
 * tests/audit-db (Docker): npm run test:audit-db
 */
import { auditLogSql } from "../../../src/shared/audit-log";
import { cleanupQueryModules, queryModules } from "../../helpers/audit-queries";
import { DETAILED, dropTriggers, prepare } from "../../helpers/audit-capture";
import { DIALECTS, freshDatabase, stopDatabases } from "../databases";

const ENABLED = process.env.npm_lifecycle_event === "test:audit-db" || process.env.ACARAJE_AUDIT_DB === "1";

jest.setTimeout(10 * 60 * 1000);

afterAll(() => {
  cleanupQueryModules();
  stopDatabases();
});

describe.each(DIALECTS)("audit setup on %s", (dialect) => {
  const run = dialect === "sqlite" || ENABLED ? test : test.skip;

  run("a compatible table without triggers captures no table; installed triggers name their table", async () => {
    const db = await freshDatabase(dialect);
    try {
      const modules = queryModules(db);
      // The setup after \`acaraje triggers sync\` read the catalog.
      const setup = async () => {
        await modules.syncTriggers();
        return (await modules.queries.listAuditEvents(modules.run, modules.queries.auditListInput.parse({}))).setup;
      };
      const captured = (tables: string[]) => ({ state: "ready", capturedTables: tables, capture: { status: "verified", inspectedAt: "2026-12-11T10:00:00.000Z", tables } });

      await db.exec(auditLogSql(dialect));
      expect(await setup()).toEqual(captured([]));

      // Product's triggers, as auditTriggerSql installs them (the AuditLogs table already exists).
      await prepare(db, { ...DETAILED, operations: ["UPDATE"] }, { auditLogs: false });
      expect(await setup()).toEqual(captured(["Product"]));
      const detail = await modules.queries.readAuditEventDetail(modules.run, modules.queries.auditEventInput.parse({ id: 1 }));
      expect(detail.setup).toEqual(captured(["Product"]));

      // A project trigger of its own isn't capture.
      const q = (name: string) => (dialect === "mysql" ? `\`${name}\`` : `"${name}"`);
      await db.exec(
        dialect === "postgresql"
          ? `CREATE FUNCTION touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$; CREATE TRIGGER ${q("Product_touch")} BEFORE UPDATE ON ${q("Product")} FOR EACH ROW EXECUTE FUNCTION touch()`
          : dialect === "mysql"
            ? `CREATE TRIGGER ${q("Product_touch")} BEFORE UPDATE ON ${q("Product")} FOR EACH ROW SET NEW.${q("stock")} = NEW.${q("stock")}`
            : `CREATE TRIGGER ${q("Product_touch")} AFTER UPDATE ON ${q("Product")} BEGIN SELECT 1; END`,
      );
      await dropTriggers(db);
      expect(await setup()).toEqual(captured([]));
    } finally {
      await db.close();
    }
  });
});
