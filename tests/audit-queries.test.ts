/**
 * Audit Logs' read-only queries (templates/lib/audit/queries.ts) on a real SQLite database: setup
 * states, newest-first paging, metadata and record filters, and event detail. tests/audit-db runs
 * the same scenarios on PostgreSQL and MySQL (opt-in).
 */
import path from "path";

import { QUERY_SCENARIOS, cleanupQueryModules, queryModules } from "./helpers/audit-queries";
import { openSqlite, stopDatabases, tempDir } from "./audit-db/databases";

afterAll(() => {
  cleanupQueryModules();
  stopDatabases();
});

describe("queries on SQLite", () => {
  test.each(QUERY_SCENARIOS)("%s", async (_, run) => {
    const db = openSqlite(path.join(tempDir("queries"), "test.db"));
    try {
      await run(db, queryModules(db));
    } finally {
      await db.close();
    }
  });
});
