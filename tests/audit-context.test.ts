/**
 * Audit Logs' panel context (templates/lib/audit/context.ts): the action, verified actor and source
 * a panel write hands to the capture triggers, on a real SQLite database, and how the generated
 * handlers pass it. tests/audit-db runs the same database scenarios on PostgreSQL and MySQL (opt-in).
 */
import path from "path";

import { writeAuditContext } from "../templates/lib/audit/context";
import { CONTEXT_SCENARIOS, auditModules, cleanupAuditModules } from "./helpers/audit-context";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";
import { fakePrisma } from "./helpers/fake-prisma";
import { openSqlite, stopDatabases, tempDir } from "./audit-db/databases";

jest.setTimeout(60_000);

afterAll(() => {
  cleanupAuditModules();
  cleanupProjects();
  stopDatabases();
});

describe("context on SQLite", () => {
  test.each(CONTEXT_SCENARIOS)("%s", async (_, run) => {
    const db = openSqlite(path.join(tempDir("context"), "test.db"));
    try {
      await run(db, auditModules("sqlite"));
    } finally {
      await db.close();
    }
  });
});

describe("actor", () => {
  const dir = generatedProject({ orm: "pure-sql" });
  const actorWith = (session: unknown) =>
    loadGeneratedModule(dir, "lib/audit/actor.ts", { "@/lib/auth/session": { getSession: async () => session } });

  test("a signed-in account is the actor of the panel's changes, with its user id under Better Auth", async () => {
    expect(await actorWith({ username: "admin" }).panelAuditContext("Update")).toEqual({ action: "Update", actor: "admin" });
    expect(await actorWith({ username: "ana@example.com", userId: "u-7" }).panelAuditContext("Import")).toEqual({
      action: "Import",
      actor: "ana@example.com (u-7)",
    });
  });

  test("without a verified session the action is still recorded, and the actor stays unknown", async () => {
    expect(await actorWith(null).panelAuditContext("Delete")).toEqual({ action: "Delete", actor: null });
  });
});

describe("Prisma context", () => {
  const dir = generatedProject({ orm: "prisma" });
  const context = loadGeneratedModule(dir, "lib/audit/context.ts");

  test("without an AuditLogs table, a panel write runs in its transaction and writes no marker", async () => {
    const { prisma, raw, tables } = fakePrisma({ product: [] });
    await context.withAuditContext(prisma, { action: "Create", actor: "admin" }, (tx: any) => tx.product.create({ data: { name: "Lamp" } }));
    expect(tables().product).toEqual([expect.objectContaining({ name: "Lamp" })]);
    // The table is looked for before the transaction opens, so a capturing transaction's first
    // statement is its marker (tests/audit-db/regressions/concurrent-panel-writes.test.ts).
    expect(raw.map((statement) => statement.inTransaction)).toEqual([false]);
    expect(raw.some((statement) => /INSERT/i.test(statement.sql))).toBe(false);
  });

  // A client whose database has AuditLogs: the transaction left one pending row for the panel to fold.
  function capturingPrisma() {
    const statements: { sql: string; params: unknown[] }[] = [];
    const pending = [{ id: 2, tableName: "Product", operation: "UPDATE", captureMode: "Detailed", payload: '{"version":1,"fields":["stock"],"records":[]}' }];
    const client = {
      $queryRawUnsafe: async (sql: string, ...params: unknown[]) => {
        statements.push({ sql, params });
        if (/present/.test(sql)) return [{ present: 1 }];
        if (/"affectedCount" = 0/.test(sql)) return pending.splice(0);
        return [{ id: 1 }];
      },
      $executeRawUnsafe: async (sql: string, ...params: unknown[]) => {
        statements.push({ sql, params });
        return /DELETE/.test(sql) ? Math.max(1, params.length) : 1;
      },
    };
    const event = () => statements.find((statement) => /INSERT INTO "AuditLogs"/.test(statement.sql) && !/'CONTEXT'/.test(statement.sql))!;
    return { prisma: { ...client, $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(client) }, event };
  }

  test("a reversal's event carries the original event's id; other events never write the column", async () => {
    const restore = capturingPrisma();
    await context.withAuditContext(restore.prisma, { action: "Restore", actor: "admin", originalEventId: 7 }, async () => undefined);
    expect(restore.event().sql).toContain('"originalEventId"');
    expect(restore.event().params).toEqual(["Product", "UPDATE", "Restore", "admin", "panel", "Detailed", 1, expect.any(String), 7]);

    const update = capturingPrisma();
    await context.withAuditContext(update.prisma, { action: "Update", actor: "admin" }, async () => undefined);
    expect(update.event().sql).not.toContain("originalEventId");
    expect(update.event().params).toHaveLength(8);
  });

  test("the marker is written inside the transaction with the context as parameters, never as SQL text", () => {
    const source = writeAuditContext("prisma", "postgresql").toString();
    expect(source).toContain("$executeRawUnsafe");
    expect(source).not.toMatch(/\$\{context\.(action|actor)\}/);
  });
});
