/**
 * Regression (PR #27 audit): an edit that changed only a text value's letter case left no audit
 * event. The triggers decided whether a column changed with the column's own equality, which
 * follows its collation: under a case-insensitive one (MySQL's default utf8mb4_0900_ai_ci, a SQLite
 * COLLATE NOCASE column, a nondeterministic PostgreSQL collation) "Open" and "open" compare equal,
 * so the UPDATE was skipped as a no-op.
 *
 * SQLite runs with the standard suite; PostgreSQL and MySQL are opt-in with the rest of
 * tests/audit-db (Docker): npm run test:audit-db
 */
import { auditLogSql } from "../../../src/shared/audit-log";
import { AuditTable, auditTriggerSql } from "../../helpers/audit-triggers";
import { DIALECTS, Dialect, freshDatabase, stopDatabases } from "../databases";

const ENABLED = process.env.npm_lifecycle_event === "test:audit-db" || process.env.ACARAJE_AUDIT_DB === "1";

jest.setTimeout(10 * 60 * 1000);

afterAll(() => stopDatabases());

// A status column whose collation ignores letter case.
const TICKET_DDL: Record<Dialect, string[]> = {
  postgresql: [
    `CREATE COLLATION "acaraje_ci" (provider = icu, locale = 'und-u-ks-level2', deterministic = false)`,
    `CREATE TABLE "Ticket" ("id" SERIAL PRIMARY KEY, "status" TEXT COLLATE "acaraje_ci")`,
  ],
  mysql: ["CREATE TABLE `Ticket` (`id` INT AUTO_INCREMENT PRIMARY KEY, `status` VARCHAR(32) COLLATE utf8mb4_0900_ai_ci) ENGINE=InnoDB"],
  sqlite: [`CREATE TABLE "Ticket" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "status" TEXT COLLATE NOCASE)`],
};

const TICKET: AuditTable = { table: "Ticket", columns: [{ name: "id", kind: "value" }, { name: "status", kind: "value" }], primaryKey: ["id"] };

const q = (dialect: Dialect, name: string) => (dialect === "mysql" ? `\`${name}\`` : `"${name}"`);

describe.each(DIALECTS)("case-only edits on %s", (dialect) => {
  const run = dialect === "sqlite" || ENABLED ? test : test.skip;

  run("a case-only change is recorded with its values; a true no-op, nulls included, is not", async () => {
    const db = await freshDatabase(dialect);
    try {
      await db.exec(auditLogSql(dialect));
      for (const statement of TICKET_DDL[dialect]) await db.exec(statement);
      const capture = { operations: ["UPDATE" as const], fields: ["status"], mode: "Detailed" as const, summaryKeys: false };
      for (const statement of auditTriggerSql(dialect, TICKET, capture).create) await db.exec(statement);
      const set = (value: string | null) => db.query(`UPDATE ${q(dialect, "Ticket")} SET ${q(dialect, "status")} = ? WHERE ${q(dialect, "id")} = 1`, [value]);
      await db.query(`INSERT INTO ${q(dialect, "Ticket")} (${q(dialect, "status")}) VALUES (?)`, ["Open"]);
      // The collation really folds case, so the test proves what it claims.
      const [equal] = await db.query(`SELECT COUNT(*) AS ${q(dialect, "n")} FROM ${q(dialect, "Ticket")} WHERE ${q(dialect, "status")} = ?`, ["open"]);
      expect(Number(equal.n)).toBe(1);

      await set("open"); // case only: recorded
      await set("open"); // no change: not recorded
      await set(null); // to null: recorded
      await set(null); // null to null: not recorded
      await set("open"); // from null: recorded

      const rows = await db.query(`SELECT ${q(dialect, "payload")} FROM ${q(dialect, "AuditLogs")} ORDER BY ${q(dialect, "id")}`);
      const records = rows.map((row) => {
        const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
        const [record] = payload.records;
        return { fields: payload.fields, before: record.before, after: record.after };
      });
      expect(records).toEqual([
        { fields: ["status"], before: { status: "Open" }, after: { status: "open" } },
        { fields: ["status"], before: { status: "open" }, after: { status: null } },
        { fields: ["status"], before: { status: null }, after: { status: "open" } },
      ]);
    } finally {
      await db.close();
    }
  });
});
