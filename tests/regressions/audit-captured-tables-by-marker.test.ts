/**
 * Regression: the Audit Logs viewer decided which tables were captured by trigger name (any
 * trigger named acaraje_audit_*), while audit triggers are recognised by their ownership marker
 * only. A project trigger that happened to use the prefix was reported as capture, and a capture
 * trigger renamed by hand wasn't. The viewer now reads the trigger catalog recorded in
 * lib/parsed-triggers.ts, classified by marker like the Triggers pages, and says when it was read.
 */
import path from "path";

import { auditLogSql } from "../../src/shared/audit-log";
import { cleanupQueryModules, queryModules } from "../helpers/audit-queries";
import { PRODUCT, DETAILED } from "../helpers/audit-capture";
import { auditTriggerSql } from "../helpers/audit-triggers";
import { openSqlite, stopDatabases, tempDir } from "../audit-db/databases";

afterAll(() => {
  cleanupQueryModules();
  stopDatabases();
});

test("captured tables are those with marked audit triggers, whatever the triggers are named", async () => {
  const db = openSqlite(path.join(tempDir("captured-by-marker"), "test.db"));
  try {
    await db.exec(auditLogSql("sqlite"));
    await db.exec(`CREATE TABLE "Product" ("id" INTEGER PRIMARY KEY, "name" TEXT, "price" REAL, "stock" INTEGER, "status" TEXT, "photo" BLOB, "passwordHash" TEXT)`);
    await db.exec(`CREATE TABLE "Category" ("id" INTEGER PRIMARY KEY, "name" TEXT)`);

    // A project trigger of its own that happens to use the capture prefix: not capture.
    await db.exec(`CREATE TRIGGER "acaraje_audit_Category_touch" AFTER UPDATE ON "Category" BEGIN SELECT 1; END`);
    // A real capture trigger, renamed by hand: still capture.
    const [insert] = auditTriggerSql("sqlite", PRODUCT, { ...DETAILED, operations: ["INSERT"] }).create;
    await db.exec(insert.replace('"acaraje_audit_Product_insert"', '"product_history"'));

    const modules = queryModules(db);
    await modules.syncTriggers();
    const { setup } = await modules.queries.listAuditEvents(modules.run, modules.queries.auditListInput.parse({}));
    expect(setup).toEqual({ state: "ready", capturedTables: ["Product"], capture: { status: "verified", inspectedAt: "2026-12-11T10:00:00.000Z", tables: ["Product"] } });
  } finally {
    await db.close();
  }
});

test("before the catalog has been read, which tables are captured is unknown, not none", async () => {
  const db = openSqlite(path.join(tempDir("captured-unread"), "test.db"));
  try {
    await db.exec(auditLogSql("sqlite"));
    const modules = queryModules(db);
    const { setup } = await modules.queries.listAuditEvents(modules.run, modules.queries.auditListInput.parse({}));
    expect(setup).toEqual({ state: "ready", capturedTables: [], capture: { status: "unavailable", reason: "The trigger catalog hasn't been read yet." } });
  } finally {
    await db.close();
  }
});
