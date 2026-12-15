/**
 * Regression (PR #27 audit): a credential used as a record key reached the audit log. The triggers
 * kept credentials and binary columns out of before/after values, but copied every primary-key
 * column into the record's key, and the event detail returned stored keys unchanged. A table
 * identified by a token or secret therefore had that credential stored and shown.
 */
import path from "path";

import { auditLogSql } from "../../src/shared/audit-log";
import { AuditCapture, AuditTable, auditTriggerSql } from "../helpers/audit-triggers";
import { cleanupQueryModules, queryModules } from "../helpers/audit-queries";
import { openSqlite, stopDatabases, tempDir } from "../audit-db/databases";

afterAll(() => {
  cleanupQueryModules();
  stopDatabases();
});

// A table identified by a credential: an API token.
const API_KEY: AuditTable = {
  table: "ApiKey",
  columns: [
    { name: "token", kind: "value" },
    { name: "label", kind: "value" },
  ],
  primaryKey: ["token"],
};

const capture = (mode: AuditCapture["mode"], summaryKeys: boolean): AuditCapture => ({ operations: ["INSERT", "UPDATE", "DELETE"], fields: ["token", "label"], mode, summaryKeys });

describe.each(["postgresql", "mysql", "sqlite"] as const)("capture of a table keyed by a credential (%s)", (dialect) => {
  test("refuses the modes that store record keys", () => {
    expect(() => auditTriggerSql(dialect, API_KEY, capture("Detailed", false))).toThrow('ApiKey is identified by "token"');
    expect(() => auditTriggerSql(dialect, API_KEY, capture("Summary", true))).toThrow('ApiKey is identified by "token"');
  });

  test("refuses them for a binary key part too", () => {
    const blobKeyed: AuditTable = { table: "Asset", columns: [{ name: "digest", kind: "binary" }, { name: "name", kind: "value" }], primaryKey: ["digest"] };
    expect(() => auditTriggerSql(dialect, blobKeyed, { ...capture("Detailed", false), fields: ["name"] })).toThrow('Asset is identified by "digest"');
  });
});

test("Summary without keys still captures the table, and stores no credential", async () => {
  const db = openSqlite(path.join(tempDir("credential-keys"), "test.db"));
  try {
    await db.exec(auditLogSql("sqlite"));
    await db.exec(`CREATE TABLE "ApiKey" ("token" TEXT PRIMARY KEY, "label" TEXT)`);
    for (const statement of auditTriggerSql("sqlite", API_KEY, capture("Summary", false)).create) await db.exec(statement);
    await db.query(`INSERT INTO "ApiKey" ("token", "label") VALUES (?, ?)`, ["tok_live_s3cr3t", "CI"]);
    await db.query(`UPDATE "ApiKey" SET "label" = ? WHERE "token" = ?`, ["Deploy", "tok_live_s3cr3t"]);

    const rows = await db.query(`SELECT "operation", "payload" FROM "AuditLogs" ORDER BY "id"`);
    expect(rows.map((row) => row.operation)).toEqual(["INSERT", "UPDATE"]);
    expect(JSON.stringify(rows)).not.toContain("tok_live_s3cr3t");
  } finally {
    await db.close();
  }
});

test("an event's detail withholds a credential stored in a record key by another source", async () => {
  const db = openSqlite(path.join(tempDir("credential-keys"), "test.db"));
  try {
    await db.exec(auditLogSql("sqlite"));
    const payload = { version: 1, fields: ["label"], records: [{ key: { token: "tok_live_s3cr3t", region: "eu" }, after: { label: "CI" } }] };
    await db.query(`INSERT INTO "AuditLogs" ("tableName", "operation", "captureMode", "affectedCount", "payload") VALUES ('ApiKey', 'INSERT', 'Detailed', 1, ?)`, [
      JSON.stringify(payload),
    ]);
    const modules = queryModules(db);
    const detail = await modules.queries.readAuditEventDetail(modules.run, modules.queries.auditEventInput.parse({ id: 1 }));
    expect(detail.event.records.items).toEqual([{ key: { region: "eu" }, after: { label: "CI" } }]);
    expect(JSON.stringify(detail)).not.toContain("tok_live_s3cr3t");
  } finally {
    await db.close();
  }
});
