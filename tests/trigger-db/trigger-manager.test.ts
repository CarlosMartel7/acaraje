/**
 * Trigger Manager end to end in generated panels, on real databases: PostgreSQL, MySQL and SQLite,
 * each with Prisma and pure SQL (Kysely), each through REST and tRPC. Opt-in like tests/audit-db
 * (Docker, and the Prisma CLI, Prisma client and better-sqlite3 generated panels install, from the
 * network):
 *
 *   npm run test:trigger-db
 *
 * Each panel goes through what a developer does: read the catalog, change a trigger with SQL of
 * their own and synchronize, review changes in the panel and save them for the CLI, prepare them
 * (only locally), apply them after confirming, configure audit capture, and see failed or partly
 * applied changes reported as the catalog shows them. The CLI runs the panel's own
 * scripts/acaraje-triggers.ts with tsx and, for Prisma panels, the panel's Prisma CLI.
 */
import fs from "fs";
import path from "path";

import { ApiLayer } from "../../src/shared/api-layer";
import { cleanupProjects } from "../helpers/generated-project";
import { DIALECTS, Dialect, stopDatabases } from "../audit-db/databases";
import { Orm, TriggerPanel, openTriggerPanel } from "./trigger-panel";

// The CLI's prompts are answered by the rig.
jest.mock("@clack/prompts", () => ({}));

const ENABLED = process.env.npm_lifecycle_event === "test:trigger-db" || process.env.ACARAJE_TRIGGER_DB === "1";
const suite = ENABLED ? describe : describe.skip;

jest.setTimeout(10 * 60 * 1000);

afterAll(() => {
  stopDatabases();
  cleanupProjects();
});

const q = (dialect: Dialect, name: string) => (dialect === "mysql" ? `\`${name}\`` : `"${name}"`);

// A trigger of the developer's own on Product, an edit of it, and an edit that can only fail once
// Product's "extra" column is gone (PostgreSQL and MySQL check the columns a trigger names when it
// is created; SQLite only when it runs, so its failing change targets a dropped table instead).
const TOUCH: Record<Dialect, { setup: string[]; create: string; edited: string; changedByHand: string; breaking: string }> = {
  postgresql: {
    setup: [`CREATE FUNCTION touch_product() RETURNS trigger AS $$ BEGIN NEW."status" := 'touched'; RETURN NEW; END $$ LANGUAGE plpgsql`],
    create: `CREATE TRIGGER touch BEFORE UPDATE ON "Product" FOR EACH ROW EXECUTE FUNCTION touch_product()`,
    edited: `CREATE TRIGGER touch BEFORE UPDATE ON "Product" FOR EACH ROW WHEN (OLD."name" IS DISTINCT FROM NEW."name") EXECUTE FUNCTION touch_product()`,
    changedByHand: `CREATE TRIGGER touch BEFORE INSERT OR UPDATE ON "Product" FOR EACH ROW EXECUTE FUNCTION touch_product()`,
    breaking: `CREATE TRIGGER touch BEFORE UPDATE ON "Product" FOR EACH ROW WHEN (NEW."extra" IS NOT NULL) EXECUTE FUNCTION touch_product()`,
  },
  mysql: {
    setup: [],
    create: "CREATE TRIGGER touch BEFORE UPDATE ON `Product` FOR EACH ROW SET NEW.`status` = 'touched'",
    edited: "CREATE TRIGGER touch BEFORE UPDATE ON `Product` FOR EACH ROW SET NEW.`status` = CONCAT('edited ', NEW.`name`)",
    changedByHand: "CREATE TRIGGER touch BEFORE UPDATE ON `Product` FOR EACH ROW SET NEW.`status` = 'by hand'",
    breaking: "CREATE TRIGGER touch BEFORE UPDATE ON `Product` FOR EACH ROW SET NEW.`extra` = 'x'",
  },
  sqlite: {
    setup: [],
    create: `CREATE TRIGGER touch AFTER UPDATE ON "Product" BEGIN UPDATE "Product" SET "status" = 'touched' WHERE "id" = NEW."id" AND "status" IS NOT 'touched'; END`,
    edited: `CREATE TRIGGER touch AFTER UPDATE ON "Product" WHEN NEW."name" <> OLD."name" BEGIN UPDATE "Product" SET "status" = 'touched' WHERE "id" = NEW."id"; END`,
    changedByHand: `CREATE TRIGGER touch AFTER UPDATE ON "Product" BEGIN SELECT 'by hand'; END`,
    breaking: "",
  },
};

const DETAILED: Triggers.AuditCaptureSettings = { operations: ["INSERT", "UPDATE", "DELETE"], fields: ["id", "name", "status", "extra"], mode: "Detailed", summaryKeys: false };
const PRODUCT_COLUMNS = ["id", "name", "status", "extra"].map((name) => ({ name, kind: "value" }));

const definitionOf = (catalog: Triggers.Catalog, name: string) => catalog.triggers.find((trigger) => trigger.name === name)?.definition ?? null;
const idOf = (panel: TriggerPanel, name: string) => {
  const trigger = panel.parsed().catalog.triggers.find((candidate) => candidate.name === name);
  if (!trigger) throw new Error(`${name} isn't in lib/parsed-triggers.ts`);
  return trigger.id;
};

suite("Trigger Manager in generated panels on real databases", () => {
  describe.each(DIALECTS)("%s", (dialect) => {
    describe.each([
      ["prisma", "rest"],
      ["prisma", "trpc"],
      ["pure-sql", "rest"],
      ["pure-sql", "trpc"],
    ] as [Orm, ApiLayer][])("%s + %s", (orm, api) => {
      let panel: TriggerPanel;
      const touch = TOUCH[dialect];
      const t = (name: string) => q(dialect, name);
      const auditOperations = async () =>
        (await panel.database.query(`SELECT ${t("operation")} AS ${t("operation")} FROM ${t("AuditLogs")} ORDER BY ${t("id")}`)).map((row) => row.operation);

      beforeAll(async () => {
        panel = await openTriggerPanel(dialect, orm, api);
      });
      afterAll(async () => {
        await panel?.close();
      });

      test("reads the catalog, and sync reports SQL changed outside the panel without writing to the database", async () => {
        const first = panel.sync();
        expect(first).toMatchObject({ ok: true, message: "The panel shows the 0 installed triggers as they are now." });

        for (const statement of [...touch.setup, touch.create]) await panel.database.exec(statement);
        const before = await panel.catalog();
        const second = panel.sync();
        expect(second.ok).toBe(true);
        expect(second.log.join("\n")).toContain("Added:\n  - touch on ");
        expect(await panel.catalog()).toEqual(before);
        expect(definitionOf(panel.parsed().catalog, "touch")).toBe(definitionOf(before, "touch"));
        expect(panel.parsed().catalog.triggers.find((trigger) => trigger.name === "touch")?.ownership).toEqual({ managed: false });
      });

      test("an edit reviewed in the panel is prepared locally and applied only once confirmed", async () => {
        const original = definitionOf(await panel.catalog(), "touch");
        const id = await panel.propose({ operation: "edit", id: idOf(panel, "touch"), sql: touch.edited });

        const prepared = await panel.cli("prepare", id, { prepareOnly: true });
        expect(prepared).toMatchObject({ ok: true, asked: [] });
        expect(definitionOf(await panel.catalog(), "touch")).toBe(original);
        const migrations = orm === "prisma" ? path.join(panel.dir, "prisma", "migrations") : path.join(panel.dir, "database", "trigger-migrations");
        expect(fs.readdirSync(migrations)).toEqual([expect.stringMatching(new RegExp(`_acaraje_triggers_${id}(\\.sql)?$`))]);

        const declined = await panel.cli("apply", id, { answer: false });
        expect(declined).toMatchObject({ ok: true, asked: [expect.stringMatching(/^Apply this change to \w+ · .+ now\?$/)] });
        expect(definitionOf(await panel.catalog(), "touch")).toBe(original);

        const applied = await panel.cli("apply", id);
        expect(applied.log.join("\n")).not.toContain("WARN");
        expect(applied).toMatchObject({ ok: true, message: "The panel shows the installed triggers as they are now." });
        const after = await panel.catalog();
        expect(definitionOf(after, "touch")).not.toBe(original);
        expect(definitionOf(panel.parsed().catalog, "touch")).toBe(definitionOf(after, "touch"));
        if (orm === "prisma") {
          const rows = await panel.database.query(`SELECT migration_name, finished_at FROM _prisma_migrations`);
          expect(rows).toEqual([expect.objectContaining({ migration_name: expect.stringContaining(`_acaraje_triggers_${id}`) })]);
          expect(rows[0].finished_at).not.toBeNull();
        }
      });

      test("a proposal reviewed against triggers that changed since is refused, and nothing runs", async () => {
        const id = await panel.propose({ operation: "remove", id: idOf(panel, "touch") });
        await panel.database.exec(dialect === "postgresql" ? `DROP TRIGGER touch ON "Product"` : "DROP TRIGGER touch");
        await panel.database.exec(touch.changedByHand);
        const before = await panel.catalog();
        const outcome = await panel.cli("prepare", id);
        expect(outcome.ok).toBe(false);
        expect(outcome.message).toContain("changed since the proposal was reviewed");
        expect(outcome.message).toContain("Review the change again in the panel and save a new proposal.");
        expect(outcome.asked).toEqual([]);
        expect(await panel.catalog()).toEqual(before);
        expect(panel.sync().log.join("\n")).toContain("Changed:\n  - touch on ");
      });

      test("audit capture is enabled, changed and disabled through the CLI, and captured events stay", async () => {
        expect(panel.productCapture()).toEqual({ status: "none" });
        const enable = await panel.propose({ operation: "audit", table: "Product", capture: DETAILED });
        expect(await panel.cli("prepare", enable)).toMatchObject({ ok: true });
        expect(panel.productCapture()).toMatchObject({ status: "configured", capture: DETAILED, verified: true });

        await panel.database.query(`INSERT INTO ${t("Product")} (${t("name")}) VALUES ('Lamp')`);
        await panel.database.query(`UPDATE ${t("Product")} SET ${t("extra")} = 'blue'`);
        expect(await auditOperations()).toEqual(["INSERT", "UPDATE"]);

        const change = await panel.propose({ operation: "audit", table: "Product", capture: { ...DETAILED, operations: ["DELETE"] } });
        expect(await panel.cli("prepare", change)).toMatchObject({ ok: true });
        expect(panel.productCapture()).toMatchObject({ status: "configured", capture: { operations: ["DELETE"] }, verified: true });
        await panel.database.query(`INSERT INTO ${t("Product")} (${t("name")}) VALUES ('Desk')`);
        await panel.database.query(`DELETE FROM ${t("Product")} WHERE ${t("name")} = 'Desk'`);
        expect(await auditOperations()).toEqual(["INSERT", "UPDATE", "DELETE"]);

        const disable = await panel.propose({ operation: "audit", table: "Product", capture: null });
        expect(await panel.cli("prepare", disable)).toMatchObject({ ok: true });
        expect(panel.productCapture()).toEqual({ status: "none" });
        expect((await panel.catalog()).triggers.map((trigger) => trigger.name)).toEqual(["touch"]);
        expect(await auditOperations()).toEqual(["INSERT", "UPDATE", "DELETE"]);
      });

      test("capture SQL applied outside the panel is read back after sync; hand edits are kept and reported", async () => {
        const sql = panel.auditSql();
        const table = { table: "Product", columns: PRODUCT_COLUMNS, primaryKey: ["id"] };
        const summary = { operations: ["INSERT", "UPDATE"], fields: ["id", "name"], mode: "Summary", summaryKeys: true };
        for (const statement of sql.auditTriggerSql(dialect, table, summary).create) await panel.database.exec(statement);
        expect(panel.sync().log.join("\n")).toContain("Added:");
        expect(panel.productCapture()).toEqual({ status: "configured", capture: summary, triggers: expect.any(Array), verified: true });

        // A capture trigger's SQL changed by hand.
        if (dialect === "postgresql") {
          const fn = (await panel.catalog()).triggers.find((trigger) => trigger.name.startsWith("acaraje_audit_"))!.function!.definition!;
          await panel.database.exec(fn.replace("INSERT INTO", "-- edited by hand\n  INSERT INTO"));
        } else {
          const [insert] = sql.auditTriggerSql(dialect, table, summary).create.filter((statement: string) => statement.includes("_insert"));
          await panel.database.exec(dialect === "mysql" ? "DROP TRIGGER `acaraje_audit_Product_insert`" : `DROP TRIGGER "acaraje_audit_Product_insert"`);
          await panel.database.exec(insert.replace("INSERT INTO", "-- edited by hand\n  INSERT INTO"));
        }
        const synced = panel.sync();
        expect(synced.log.join("\n")).toContain("Changed:");
        expect(panel.productCapture()).toMatchObject({ status: "unreadable", reason: expect.stringContaining("was changed after Acarajé generated it") });
        expect(await panel.refusals({ operation: "audit", table: "Product", capture: DETAILED })).toEqual([expect.stringContaining("was changed after Acarajé generated it")]);

        // Disabling stays possible, and removes the hand-edited triggers too.
        const disable = await panel.propose({ operation: "audit", table: "Product", capture: null });
        expect(await panel.cli("prepare", disable)).toMatchObject({ ok: true });
        expect(panel.productCapture()).toEqual({ status: "none" });
      });

      test("a change that fails while applying is reported as the catalog shows it", async () => {
        if (dialect === "sqlite") {
          await panel.database.exec(`CREATE TABLE "Gone" ("id" INTEGER PRIMARY KEY)`);
          panel.sync();
          const id = await panel.propose({ operation: "create", sql: `CREATE TRIGGER gone_touch AFTER INSERT ON "Gone" BEGIN SELECT 1; END` });
          await panel.database.exec(`DROP TABLE "Gone"`);
          const outcome = await panel.cli("prepare", id);
          expect(outcome).toMatchObject({ ok: false, message: expect.stringContaining("The change wasn't applied") });
          expect(outcome.log.join("\n")).toContain("WARN Applying failed");
          expect((await panel.catalog()).triggers.map((trigger) => trigger.name)).toEqual(["touch"]);
          return;
        }

        panel.sync();
        const before = definitionOf(await panel.catalog(), "touch");
        const id = await panel.propose({ operation: "edit", id: idOf(panel, "touch"), sql: touch.breaking });
        await panel.database.exec(`ALTER TABLE ${t("Product")} DROP COLUMN ${t("extra")}`);
        const outcome = await panel.cli("prepare", id);
        expect(outcome.ok).toBe(false);
        expect(outcome.log.join("\n")).toContain("WARN Applying failed");
        if (dialect === "postgresql") {
          // One transaction: the DROP was rolled back with the failed CREATE.
          expect(outcome.message).toContain("The change wasn't applied");
          expect(definitionOf(await panel.catalog(), "touch")).toBe(before);
        } else {
          // MySQL commits each statement: the DROP stayed.
          expect(outcome.message).toContain("The change was only partly applied.");
          expect(outcome.message).toContain("touch on Product was dropped.");
          expect(outcome.message).toContain("touch on Product wasn't created again.");
          expect((await panel.catalog()).triggers).toEqual([]);
        }
        expect(panel.parsed().catalog).toEqual(await panel.catalog());
      });
    });
  });
});
