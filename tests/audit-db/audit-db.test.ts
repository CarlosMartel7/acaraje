/**
 * Audit Logs on real databases. Opt-in, because it starts PostgreSQL and MySQL in Docker and
 * installs the Prisma CLI generated panels use (network):
 *
 *   npm run test:audit-db
 *
 * Every README schema template is applied the way a project applies it (the SQL as written; the
 * Prisma models with `prisma db push`), then representative events are stored and read back
 * through the panel's own lib/audit/contract.ts.
 */
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

import { auditLogPrismaModel, auditLogSql } from "../../src/shared/audit-log";
import { cleanupProjects, generatedProject } from "../helpers/generated-project";
import { loadGeneratedModule } from "../helpers/generated-module";
import { REPRESENTATIVE_EVENTS } from "../helpers/audit-fixtures";
import { CAPTURE_SCENARIOS } from "../helpers/audit-capture";
import { CONTEXT_SCENARIOS, auditModules, cleanupAuditModules } from "../helpers/audit-context";
import { QUERY_SCENARIOS, cleanupQueryModules, queryModules } from "../helpers/audit-queries";
import { RECORD_HISTORY_SCENARIOS } from "../helpers/record-history-queries";
import { DIALECTS, Dialect, TestDatabase, freshDatabase, openSqlite, stopDatabases, tableColumns, tempDir } from "./databases";

const ENABLED = process.env.npm_lifecycle_event === "test:audit-db" || process.env.ACARAJE_AUDIT_DB === "1";
const MINUTES = 60 * 1000;
// The Prisma version generated panels depend on (templates/config/package.json.ts).
const PRISMA_VERSION = "5.22.0";

jest.setTimeout(10 * MINUTES);

const suite = ENABLED ? describe : describe.skip;

afterAll(() => {
  stopDatabases();
  cleanupProjects();
});

function contractModule() {
  return loadGeneratedModule(generatedProject({ orm: "pure-sql" }), "lib/audit/contract.ts");
}

async function insertEvent(database: TestDatabase, event: (typeof REPRESENTATIVE_EVENTS)[number][1]): Promise<void> {
  const quote = database.dialect === "mysql" ? "`" : '"';
  const columns = ["tableName", "operation", "action", "actor", "source", "captureMode", "affectedCount", "payload"];
  await database.query(
    `INSERT INTO ${quote}AuditLogs${quote} (${columns.map((c) => quote + c + quote).join(", ")}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [event.tableName, event.operation, event.action, event.actor, event.source, event.captureMode, event.affectedCount, JSON.stringify(event.payload)],
  );
}

async function expectContractRoundTrip(database: TestDatabase): Promise<void> {
  const contract = contractModule();
  expect(contract.checkAuditLogColumns(await tableColumns(database, "AuditLogs"))).toEqual({ ok: true });
  const quote = database.dialect === "mysql" ? "`" : '"';
  for (const [name, event] of REPRESENTATIVE_EVENTS) {
    await insertEvent(database, event);
    // Every column, with occurredAt selected the way the contract says the panel reads it.
    const columns = contract.AUDIT_LOG_COLUMNS.map((column: string) =>
      column === "occurredAt" ? `${contract.AUDIT_OCCURRED_AT_SQL[database.dialect]} AS ${quote}occurredAt${quote}` : quote + column + quote,
    );
    const [row] = await database.query(`SELECT ${columns.join(", ")} FROM ${quote}AuditLogs${quote} ORDER BY ${quote}id${quote} DESC LIMIT 1`);
    const read = contract.readAuditEvent(row);
    expect({ name, ...read }).toMatchObject({
      name,
      tableName: event.tableName,
      operation: event.operation,
      action: event.action,
      actor: event.actor,
      source: event.source,
      captureMode: event.captureMode,
      affectedCount: event.affectedCount,
      payload: { ok: true, payload: event.payload },
      originalEventId: null,
    });
    // Recorded just now, whatever the session's time zone.
    expect(Math.abs(Date.parse(read.occurredAt) - Date.now())).toBeLessThan(60_000);
  }
}

suite("README SQL templates on real databases", () => {
  test.each(DIALECTS)("the %s template creates a table that stores and reads every representative event", async (dialect) => {
    const database = await freshDatabase(dialect);
    try {
      await database.exec(auditLogSql(dialect));
      await expectContractRoundTrip(database);
    } finally {
      await database.close();
    }
  });
});

suite("README Prisma models through prisma db push", () => {
  let prismaDir: string;

  beforeAll(() => {
    prismaDir = tempDir("prisma-cli");
    fs.writeFileSync(path.join(prismaDir, "package.json"), JSON.stringify({ name: "audit-db-prisma", private: true }));
    execFileSync("npm", ["install", "--no-audit", "--no-fund", `prisma@${PRISMA_VERSION}`], { cwd: prismaDir, stdio: "pipe" });
  });

  function push(dialect: Dialect, url: string): void {
    const schema = path.join(prismaDir, `schema-${dialect}.prisma`);
    fs.writeFileSync(schema, `datasource db {\n  provider = "${dialect}"\n  url      = "${url}"\n}\n\n${auditLogPrismaModel(dialect)}\n`);
    execFileSync(path.join(prismaDir, "node_modules", ".bin", "prisma"), ["db", "push", "--skip-generate", "--schema", schema], {
      cwd: prismaDir,
      stdio: "pipe",
    });
  }

  test.each(DIALECTS)("the %s model creates a table that stores and reads every representative event", async (dialect) => {
    if (dialect === "sqlite") {
      const file = path.join(tempDir("prisma-sqlite"), "dev.db");
      push(dialect, `file:${file}`);
      const database = openSqlite(file);
      try {
        await expectContractRoundTrip(database);
      } finally {
        await database.close();
      }
      return;
    }
    const database = await freshDatabase(dialect);
    try {
      push(dialect, database.url);
      await expectContractRoundTrip(database);
    } finally {
      await database.close();
    }
  });
});

suite("capture triggers on real databases", () => {
  describe.each(DIALECTS)("%s", (dialect) => {
    test.each(CAPTURE_SCENARIOS)("%s", async (_, run) => {
      const database = await freshDatabase(dialect);
      try {
        await run(database, contractModule());
      } finally {
        await database.close();
      }
    });
  });
});

suite("panel audit context on real databases", () => {
  afterAll(cleanupAuditModules);
  describe.each(DIALECTS)("%s", (dialect) => {
    test.each(CONTEXT_SCENARIOS)("%s", async (_, run) => {
      // One connection, so a later write reuses the connection the panel's transaction used.
      const database = await freshDatabase(dialect, 1);
      try {
        await run(database, auditModules(dialect));
      } finally {
        await database.close();
      }
    });
  });
});

suite("audit queries on real databases", () => {
  afterAll(cleanupQueryModules);
  describe.each(DIALECTS)("%s", (dialect) => {
    test.each(QUERY_SCENARIOS)("%s", async (_, run) => {
      const database = await freshDatabase(dialect);
      try {
        await run(database, queryModules(database));
      } finally {
        await database.close();
      }
    });
  });
});

suite("record history on real databases", () => {
  afterAll(cleanupQueryModules);
  describe.each(DIALECTS)("%s", (dialect) => {
    test.each(RECORD_HISTORY_SCENARIOS)("%s", async (_, run) => {
      const database = await freshDatabase(dialect);
      try {
        await run(database, queryModules(database));
      } finally {
        await database.close();
      }
    });
  });
});
