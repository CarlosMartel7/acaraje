/**
 * Database View Support end to end in generated panels, on real databases: PostgreSQL, MySQL and
 * SQLite, each with Prisma and pure SQL (Kysely), each through REST and tRPC. Opt-in like
 * tests/trigger-db (Docker, and the Prisma CLI, Prisma client and better-sqlite3 generated panels
 * install, from the network):
 *
 *   npm run test:view-db
 *
 * Each panel goes through what a developer does: views of their own are discovered and read as
 * keyless, read-only pages with search, filters and sorting; their rows are exported; pages are
 * removed and restored; a view is created through the local SQL manager and applied by the CLI only
 * after consent; a change other views depend on is refused; an edit keeps the view's privileges,
 * options and triggers (or is refused when it can't); a view dropped by hand is diagnosed as drift
 * and synchronized; and a synchronization that can't reach the database keeps the last state.
 */
import fs from "fs";
import path from "path";

import { ApiLayer } from "../../src/shared/api-layer";
import { cleanupProjects } from "../helpers/generated-project";
import { DIALECTS, Dialect, stopDatabases } from "../audit-db/databases";
import { Orm, ViewPanel, openViewPanel, q } from "./view-panel";

// The CLI's prompts are answered by the rig.
jest.mock("@clack/prompts", () => ({}));

const ENABLED = process.env.npm_lifecycle_event === "test:view-db" || process.env.ACARAJE_VIEW_DB === "1";
const suite = ENABLED ? describe : describe.skip;

jest.setTimeout(10 * 60 * 1000);

afterAll(() => {
  stopDatabases();
  cleanupProjects();
});

const views = (dialect: Dialect) => {
  const c = (name: string) => q(dialect, name);
  return [
    `CREATE VIEW ${c("CustomerDirectory")} AS SELECT ${c("tier")}, ${c("email")}, ${c("credit")} FROM ${c("Customer")}`,
    `CREATE VIEW ${c("TierCounts")} AS SELECT ${c("tier")}, COUNT(*) AS ${c("members")} FROM ${c("Customer")} GROUP BY ${c("tier")}`,
  ];
};

/**
 * A view carrying what an edit must keep, per dialect: PostgreSQL view options, a grant and a
 * comment; MySQL's ALGORITHM, SQL SECURITY and CHECK OPTION; a SQLite INSTEAD OF trigger.
 */
const KEPT_SETUP: Record<Dialect, string[]> = {
  postgresql: [
    `CREATE VIEW "Kept" WITH (security_barrier=true) AS SELECT "email", "tier" FROM "Customer"`,
    `GRANT SELECT ON "Kept" TO PUBLIC`,
    `COMMENT ON VIEW "Kept" IS 'kept by edits'`,
  ],
  mysql: ["CREATE ALGORITHM = MERGE SQL SECURITY INVOKER VIEW `Kept` AS SELECT `email`, `tier` FROM `Customer` WITH LOCAL CHECK OPTION"],
  sqlite: [
    `CREATE VIEW "Kept" AS SELECT "email", "tier" FROM "Customer"`,
    `CREATE TRIGGER "Kept_insert" INSTEAD OF INSERT ON "Kept" BEGIN INSERT INTO "Customer" ("email", "tier", "credit") VALUES (NEW."email", NEW."tier", 0); END`,
  ],
};

/** What KEPT_SETUP attached, as the database reports it now. */
const KEPT_STATE: Record<Dialect, string> = {
  postgresql: `SELECT array_to_string(c.reloptions, ',') AS options, c.relacl IS NOT NULL AS granted, obj_description(c.oid, 'pg_class') AS comment
FROM pg_class c WHERE c.relname = 'Kept'`,
  mysql: "SELECT SECURITY_TYPE AS security, CHECK_OPTION AS check_option FROM information_schema.VIEWS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Kept'",
  sqlite: "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'Kept'",
};

const GOLD = { type: "group", combinator: "and", children: [{ field: "tier", operator: "equals", value: "gold" }] };

const emails = (data: Views.RowsData) => data.records.map((record) => record.email);

/** A rows result that must have succeeded. */
function ok(result: Awaited<ReturnType<ViewPanel["rows"]>>): Views.RowsData {
  if (!result.ok) throw new Error(`Reading the view failed: ${result.error}`);
  return result.data;
}

suite("Database View Support in generated panels on real databases", () => {
  describe.each(DIALECTS)("%s", (dialect) => {
    describe.each([
      ["prisma", "rest"],
      ["prisma", "trpc"],
      ["pure-sql", "rest"],
      ["pure-sql", "trpc"],
    ] as [Orm, ApiLayer][])("%s + %s", (orm, api) => {
      let panel: ViewPanel;
      let directory: string;
      let counts: string;

      beforeAll(async () => {
        panel = await openViewPanel(dialect, orm, api, views(dialect));
        directory = panel.idOf("CustomerDirectory")!;
        counts = panel.idOf("TierCounts")!;
      });
      afterAll(() => panel?.close());

      test("discovers the developer's views and lists them without their definitions", async () => {
        expect(directory).not.toBeNull();
        expect(counts).not.toBeNull();
        const list = await panel.list();
        expect(list.status).toBe("verified");
        if (list.status !== "verified") return;
        expect(list.views?.map((view) => view.name)).toEqual(["CustomerDirectory", "TierCounts"]);
        expect(list.views?.find((view) => view.name === "CustomerDirectory")?.columns.map((column) => column.name)).toEqual(["tier", "email", "credit"]);
        expect(list.manageable).toBe(true);
        expect(JSON.stringify(list)).not.toMatch(/CREATE VIEW|SELECT/i);
      });

      test("reads keyless rows page by page in one order, searched, filtered and sorted on the server", async () => {
        const pages = [ok(await panel.rows(directory, { page: 1, pageSize: 2 })), ok(await panel.rows(directory, { page: 2, pageSize: 2 })), ok(await panel.rows(directory, { page: 3, pageSize: 2 }))];
        expect(pages[0]).toMatchObject({ total: 5, pageCount: 3, ordering: { columns: ["tier", "email", "credit"], complete: true } });
        expect(pages.flatMap(emails)).toEqual(["bo@example.com", "di@example.com", "ana@example.com", "cy@example.com", "ed@example.com"]);
        expect(Object.keys(pages[0].records[0])).toEqual(["tier", "email", "credit"]);

        expect(emails(ok(await panel.rows(directory, { search: "cy@" })))).toEqual(["cy@example.com"]);
        expect(emails(ok(await panel.rows(directory, { filters: GOLD, sortField: "credit", sortOrder: "desc" })))).toEqual(["cy@example.com", "ana@example.com"]);
        expect((await panel.rows(directory, { sortField: "id" })).ok).toBe(false);
      });

      test("exports every matching row of a view, independent of page size, in CSV, JSON and XLSX", async () => {
        const csv = await panel.exportRows(directory, { format: "csv", filters: GOLD, sortField: "credit", sortOrder: "desc", columnKeys: ["email", "credit"] });
        expect(csv.status).toBe(200);
        expect(csv.text.replace(/^﻿/, "").trim().split(/\r?\n/)).toEqual(["email,credit", "cy@example.com,25", "ana@example.com,10"]);

        const json = await panel.exportRows(directory, { format: "json", columns: "all" });
        expect(JSON.parse(json.text).map((row: { email: string }) => row.email)).toEqual(["bo@example.com", "di@example.com", "ana@example.com", "cy@example.com", "ed@example.com"]);

        const grouped = await panel.exportRows(counts, { format: "json" });
        expect(JSON.parse(grouped.text).map((row: { tier: string; members: unknown }) => [row.tier, Number(row.members)])).toEqual([
          ["basic", 2],
          ["gold", 2],
          ["silver", 1],
        ]);

        expect((await panel.exportRows(directory, { format: "xlsx" })).status).toBe(200);
        expect((await panel.exportRows(directory, { format: "csv", columnKeys: ["id"] })).status).toBe(400);
      });

      test("a removed page leaves the list, its rows and its export, and comes back when restored", async () => {
        await panel.setExposed(counts, false);
        const list = await panel.list();
        expect(list.status === "verified" && list.views?.map((view) => view.name)).toEqual(["CustomerDirectory"]);
        expect((await panel.rows(counts)).ok).toBe(false);
        expect((await panel.exportRows(counts, { format: "csv" })).status).toBe(404);
        // The database is never touched.
        expect(await panel.installed()).toEqual(["CustomerDirectory", "TierCounts"]);

        await panel.setExposed(counts, true);
        expect(ok(await panel.rows(counts)).total).toBe(3);
      });

      test("creates a view through the local manager only after consent at the CLI", async () => {
        const c = (name: string) => q(dialect, name);
        const id = await panel.propose({
          operation: "create",
          sql: `CREATE VIEW ${c("GoldCustomers")} AS SELECT ${c("email")}, ${c("credit")} FROM ${c("Customer")} WHERE ${c("tier")} = 'gold'`,
        });

        const declined = await panel.cli("prepare", id, { answer: false });
        expect(declined).toMatchObject({ ok: true, message: expect.stringContaining("Not applied") });
        expect(declined.asked).toHaveLength(1);
        expect(await panel.installed()).not.toContain("GoldCustomers");
        expect(panel.idOf("GoldCustomers")).toBeNull();

        const applied = await panel.cli("apply", id);
        expect(applied).toMatchObject({ ok: true, message: "The panel shows the installed views as they are now." });
        expect(await panel.installed()).toContain("GoldCustomers");
        const gold = panel.idOf("GoldCustomers")!;
        expect(emails(ok(await panel.rows(gold)))).toEqual(["ana@example.com", "cy@example.com"]);
        if (orm === "prisma") {
          expect(fs.readdirSync(path.join(panel.dir, "prisma", "migrations")).some((entry) => entry.includes("views"))).toBe(true);
        }
      });

      test("refuses to drop a view another view reads", async () => {
        const c = (name: string) => q(dialect, name);
        await panel.database.exec(`CREATE VIEW ${c("GoldEmails")} AS SELECT ${c("email")} FROM ${c("GoldCustomers")}`);
        expect(panel.sync()).toMatchObject({ ok: true });
        const refusals = await panel.refusals({ operation: "drop", id: panel.idOf("GoldCustomers")! });
        expect(refusals.join(" ")).toContain("is read by");
        expect(refusals.join(" ")).toContain("GoldEmails");
      });

      test("an edit keeps the view's privileges, options and triggers, and is refused when it can't", async () => {
        const c = (name: string) => q(dialect, name);
        for (const statement of KEPT_SETUP[dialect]) await panel.database.exec(statement);
        expect(panel.sync()).toMatchObject({ ok: true });
        const before = await panel.database.query(KEPT_STATE[dialect]);

        const id = await panel.propose({
          operation: "edit",
          id: panel.idOf("Kept")!,
          sql: `CREATE VIEW ${c("Kept")} AS SELECT ${c("email")}, ${c("tier")}, ${c("credit")} FROM ${c("Customer")}`,
        });
        const applied = await panel.cli("prepare", id);
        expect(applied).toMatchObject({ ok: true, message: "The panel shows the installed views as they are now." });

        expect(await panel.database.query(KEPT_STATE[dialect])).toEqual(before);
        if (dialect === "mysql") {
          const [shown] = await panel.database.query("SHOW CREATE VIEW `Kept`");
          expect(String(shown["Create View"])).toMatch(/^CREATE ALGORITHM=MERGE /);
          expect(String(shown["Create View"])).toContain("SQL SECURITY INVOKER");
        }
        if (dialect === "sqlite") {
          await panel.database.exec(`INSERT INTO "Kept" ("email", "tier") VALUES ('kept@example.com', 'basic')`);
          expect(await panel.database.query(`SELECT "credit" FROM "Customer" WHERE "email" = 'kept@example.com'`)).toEqual([{ credit: 0 }]);
        }
        expect(ok(await panel.rows(panel.idOf("Kept")!)).records[0]).toHaveProperty("credit");

        // A change that can't keep them: PostgreSQL can't replace the view in place with a column
        // removed, and recreating it would lose the grant; SQLite's trigger reads a removed column.
        if (dialect !== "mysql") {
          const refusals = await panel.refusals({ operation: "edit", id: panel.idOf("Kept")!, sql: `CREATE VIEW ${c("Kept")} AS SELECT ${c("email")} FROM ${c("Customer")}` });
          expect(refusals.join(" ")).toContain(dialect === "postgresql" ? "privileges granted on it" : "Kept_insert");
        }
      });

      test("diagnoses a view dropped by hand in a local panel only, and synchronizes it away", async () => {
        const emailsId = panel.idOf("GoldEmails")!;
        await panel.database.exec(`DROP VIEW ${q(dialect, "GoldEmails")}`);

        const local = await panel.rows(emailsId);
        expect(local.ok).toBe(false);
        if (!local.ok) {
          expect(local.error).toContain("npx acaraje views sync");
          if (api === "rest") expect(local.failure).toMatchObject({ kind: "drift", synchronize: true });
        }
        const deployed = await panel.rows(emailsId, {}, "production");
        expect(deployed.ok).toBe(false);
        if (!deployed.ok) {
          expect(deployed.error).not.toContain("views sync");
          if (api === "rest") expect(deployed.failure).toMatchObject({ kind: "query", synchronize: false });
        }

        const synced = panel.sync();
        expect(synced.ok).toBe(true);
        expect(synced.log.join("\n")).toMatch(/Removed:\n\s+- (\w+\.)?GoldEmails$/m);
        expect(panel.idOf("GoldEmails")).toBeNull();
      });

      test("a synchronization that can't reach the database keeps the last verified views", async () => {
        const env = path.join(panel.dir, ".env");
        const saved = fs.readFileSync(env, "utf-8");
        const before = panel.parsed();
        const unreachable =
          dialect === "sqlite" ? `DATABASE_URL="file:${path.join(panel.dir, "missing-dir", "panel.db")}"\n` : saved.replace(/:(\d+)\//, ":1/");
        fs.writeFileSync(env, unreachable);
        try {
          const failed = panel.sync();
          expect(failed.ok).toBe(false);
          expect(failed.message).toContain("keeps showing the views as verified at");
          expect(panel.parsed()).toEqual(before);
        } finally {
          fs.writeFileSync(env, saved);
        }
        expect(panel.sync()).toMatchObject({ ok: true });
      });
    });
  });
});
