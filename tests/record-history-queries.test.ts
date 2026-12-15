/**
 * Record History's query (readRecordHistory in templates/lib/audit/queries.ts) on a real SQLite
 * database: record isolation, bulk projection, identity gaps and paging. tests/audit-db runs the
 * same scenarios on PostgreSQL and MySQL (opt-in).
 */
import path from "path";

import { cleanupQueryModules, queryModules } from "./helpers/audit-queries";
import { RECORD_HISTORY_SCENARIOS } from "./helpers/record-history-queries";
import { openSqlite, stopDatabases, tempDir } from "./audit-db/databases";

afterAll(() => {
  cleanupQueryModules();
  stopDatabases();
});

describe("record history on SQLite", () => {
  test.each(RECORD_HISTORY_SCENARIOS)("%s", async (_, run) => {
    const db = openSqlite(path.join(tempDir("record-history"), "test.db"));
    try {
      await run(db, queryModules(db));
    } finally {
      await db.close();
    }
  });
});
