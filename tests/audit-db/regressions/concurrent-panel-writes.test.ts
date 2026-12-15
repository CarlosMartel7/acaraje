/**
 * Regression (found by the Audit Logs end-to-end matrix): concurrent panel writes failed.
 *
 * - MySQL: "Deadlock found when trying to get lock". The capture triggers found the panel's
 *   context marker with `WHERE operation = 'CONTEXT'` inside the write, where InnoDB locks what a
 *   statement reads: every transaction's marker, so two panel writes waited on each other. The
 *   pending rows were also deleted by an id range, whose gap locks block other transactions'
 *   inserts at the end of the table.
 * - SQLite with Prisma: the transaction timed out. Opening the context read (whether AuditLogs
 *   exists) before its first write, and a SQLite transaction that holds a read can't wait for
 *   another writer: it fails at once instead.
 *
 * Opt-in with the rest of tests/audit-db (Docker and the network): npm run test:audit-db
 */
import { cleanupProjects } from "../../helpers/generated-project";
import { DIALECTS, stopDatabases } from "../databases";
import { Orm, ok, openPanelRig, q } from "../panel-rig";

const ENABLED = process.env.npm_lifecycle_event === "test:audit-db" || process.env.ACARAJE_AUDIT_DB === "1";
const suite = ENABLED ? describe : describe.skip;

jest.setTimeout(10 * 60 * 1000);

afterAll(() => {
  stopDatabases();
  cleanupProjects();
});

suite.each(DIALECTS)("concurrent panel writes on %s", (dialect) => {
  test.each(["prisma", "pure-sql"] as Orm[])("%s: two accounts' writes at once all commit, each as its own account's events", async (orm) => {
    const rig = await openPanelRig(dialect, orm, "rest", 4);
    const { database, panel } = rig;
    try {
      const accounts = ["alice", "bob"];
      await Promise.all(accounts.flatMap((account) => Array.from({ length: 6 }, (_, i) => panel.as(account, async () => ok(await panel.create({ name: `${account} ${i}` }))))));
      const idsOf = async (account: string) =>
        (await database.query(`SELECT ${q(dialect, "id")} AS ${q(dialect, "id")} FROM ${q(dialect, "Product")} WHERE ${q(dialect, "name")} LIKE ?`, [`${account} %`])).map((row) =>
          Number(row.id),
        );
      const owned = await Promise.all(accounts.map(idsOf));
      await Promise.all(accounts.map((account, i) => panel.as(account, async () => ok(await panel.removeMany(owned[i])))));

      const events = ok(await panel.auditRead("list", { limit: "100" })).events;
      const summary = events.map((event: any) => `${event.operation} ${event.actor} ${event.affectedCount}`).sort();
      expect(summary).toEqual([...Array(6).fill("INSERT alice 1"), "DELETE alice 6", ...Array(6).fill("INSERT bob 1"), "DELETE bob 6"].sort());
    } finally {
      await rig.close();
    }
  });
});
