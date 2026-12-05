/**
 * Data Import across a generated panel's lifetime, for every supported combination of schema input
 * (Prisma, raw SQL) and API layer (REST, tRPC): CSV and JSON imports, permissions, limits,
 * transactional rollback, retries and the repeat-file warning, then a schema change applied with
 * `update-schema`, then the same workflow against the updated schema.
 *
 * Everything runs through the panel's own generated files: the import routes, lib/import/client.ts
 * as the dialog drives it (fetch is routed to the route handlers; see helpers/import-panel.ts) and
 * the panel's lib/parsed-schema.ts. Pure-SQL panels run on a real in-memory SQLite database; Prisma
 * panels on an in-memory Prisma Client (helpers/fake-prisma.ts), since the suite has no generated
 * client or database server. update-schema runs as in tests/update-schema-e2e.test.ts, with
 * child_process mocked.
 */
import fs from "fs";
import path from "path";

import { ApiLayer } from "../src/shared/api-layer";
import { IMPORT_LEDGER_PRISMA_MODEL, prismaLedgerModel } from "../src/shared/import-ledger";
import { fakePrisma } from "./helpers/fake-prisma";
import { cleanupProjects, generatedProject, read, schemaFile, writeSchema } from "./helpers/generated-project";
import { importPanel, memoryStorage } from "./helpers/import-panel";
import { runCommand } from "./helpers/run-command";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  execSync: () => undefined,
  spawnSync: (...args: unknown[]) => (mockSpawnSync ? mockSpawnSync(...args) : { status: 0, stdout: "", stderr: "" }),
}));
const shellExitCodes: number[] = [];
mockSpawnSync = jest.fn((_file: string, _args: string[], options?: { cwd?: string }) => {
  if (!options?.cwd) return { status: 0, stdout: "", stderr: "" };
  return { status: shellExitCodes.shift() ?? 0, stdout: "", stderr: "" };
});

jest.setTimeout(60_000);
afterAll(cleanupProjects);

type Orm = "prisma" | "pure-sql";

const ADA = "11111111-1111-4111-8111-111111111111";
const BOOKS = "33333333-3333-4333-8333-333333333333";
const CUSTOMIZATION = "\n// Customized by the developer.\n";

/** The schema change applied with update-schema: User gains an optional nickname, Manufacturer is new. */
function editedSchema(orm: Orm, current: string): string {
  if (orm === "prisma") {
    return current
      .replace(/(model User \{[\s\S]*?\n  name\s+String\n)/, "$1  nickname  String?\n")
      .concat("\nmodel Manufacturer {\n  id      String @id @default(uuid())\n  country String\n}\n");
  }
  return current
    .replace(/(CREATE TABLE "User" \([\s\S]*?\n  "name" TEXT NOT NULL,\n)/, '$1  "nickname" TEXT,\n')
    .concat('\nCREATE TABLE "Manufacturer" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "country" TEXT NOT NULL\n);\n');
}

function crudRoute(api: ApiLayer, model: string): string {
  return api === "trpc" ? `server/trpc/routers/crud/models/${model}.ts` : `app/api/crud/${model}/route.ts`;
}

/**
 * The project's database, seeded with Ada (a user) and Books (a category). For pure SQL it is
 * created from the project's schema file, with one constraint the schema file doesn't declare
 * (categories can't be named "Forbidden") so a write can fail after validation passed; the Prisma
 * client refuses the same write.
 */
function database(orm: Orm, dir: string) {
  if (orm === "prisma") {
    const tables = { user: [{ id: ADA, email: "ada@example.com", name: "Ada" }], category: [{ id: BOOKS, name: "Books" }], product: [], manufacturer: [] };
    const fake = fakePrisma(tables, { refuse: (model, data) => (model === "category" && data.name === "Forbidden" ? "Check constraint violated" : null) });
    return {
      stubs: { "@/lib/prisma": { prisma: fake.prisma }, "@prisma/client": { Prisma: { DbNull: Symbol("DbNull") } } },
      rows: async (model: string) => fake.tables()[model.charAt(0).toLowerCase() + model.slice(1)] as Record<string, unknown>[],
      close: () => {},
    };
  }
  const schemaSql = read(dir, "database", "schema.sql").replace(
    '"name" TEXT NOT NULL UNIQUE',
    '"name" TEXT NOT NULL UNIQUE CHECK ("name" <> \'Forbidden\')',
  );
  const handle = createSqliteKysely(
    schemaSql +
      `INSERT INTO "User" ("email", "name") VALUES ('ada@example.com', 'Ada');
INSERT INTO "Category" ("name") VALUES ('Books');`,
  );
  return {
    stubs: { "@/lib/db": { db: handle.db } },
    rows: async (model: string) => (await handle.db.selectFrom(model).selectAll().orderBy("id").execute()) as Record<string, unknown>[],
    close: handle.close,
  };
}

const csv = (name: string, text: string) => new File([text], name, { type: "text/csv" });
const json = (name: string, value: unknown) => new File([JSON.stringify(value)], name, { type: "application/json" });

describe.each([
  ["prisma", "rest"],
  ["prisma", "trpc"],
  ["pure-sql", "rest"],
  ["pure-sql", "trpc"],
] as [Orm, ApiLayer][])("Data Import in a generated panel (%s + %s)", (orm, api) => {
  const dir = generatedProject({ orm, api, protectedRoutes: ["Category"] });
  // Prisma projects declare the import ledger once, as the panel's setup message asks.
  if (orm === "prisma") fs.appendFileSync(schemaFile(dir, orm), `\n${prismaLedgerModel("postgresql")}\n`);
  // A project-owned change the update must keep: a customized, protected CRUD route.
  fs.appendFileSync(path.join(dir, crudRoute(api, "Category")), CUSTOMIZATION);

  let db: ReturnType<typeof database>;
  let panel: ReturnType<typeof importPanel>;
  const open = () => {
    db = database(orm, dir);
    panel = importPanel(dir, db.stubs);
    opened = true;
  };
  let opened = false;
  const close = () => {
    if (!opened) return;
    opened = false;
    panel.restore();
    db.close();
  };
  afterAll(close);

  /** Previews, then confirms exactly what the preview validated, as the dialog does. */
  async function importFile(model: string, file: File, requestId = panel.client.newImportRequestId()) {
    const shown = await panel.client.requestImportPreview(model, file);
    expect(shown.ok).toBe(true);
    const done = await panel.client.requestImportCommit(model, file, shown.body.mappings, shown.body.validation.validRows, requestId);
    return { shown: shown.body, done };
  }

  describe("before the update", () => {
    beforeAll(open);
    afterAll(close);

    test("the table's Import action is available, and the ledger needs no further setup", async () => {
      const info = await panel.client.fetchImportInfo("User");

      expect(info.body).toMatchObject({ model: "User", importable: true, reason: null, ledgerSetup: null });
      expect(info.body.fields.map((f: any) => f.name)).toEqual(["email", "name", "role"]);
    });

    test("CSV: valid rows are created, and the rejected one is listed with its reason", async () => {
      const { shown, done } = await importFile("User", csv("users.csv", "email,name,role\ngrace@example.com,Grace,ADMIN\nada@example.com,Ada again,\nalan@example.com,Alan,\n"));

      expect(shown.validation).toMatchObject({ validCount: 2, validRows: [2, 4], rejectedCount: 1 });
      expect(done).toMatchObject({ ok: true, status: 201 });
      expect(done.body.outcome).toEqual({
        model: "User",
        fileName: "users.csv",
        rowLabel: "Row",
        rowCount: 3,
        created: 2,
        skipped: [{ number: 3, issues: [{ field: "email", message: 'Email "ada@example.com" already exists' }] }],
      });
      expect((await db.rows("User")).map((u) => [u.email, u.role ?? "BUYER"])).toEqual([
        ["ada@example.com", "BUYER"],
        ["grace@example.com", "ADMIN"],
        ["alan@example.com", "BUYER"],
      ]);
    });

    test("JSON: records resolve their relations by unique columns and land with database defaults", async () => {
      const { shown, done } = await importFile(
        "Product",
        json("products.json", [
          { name: "Lamp", price: "10.50", "seller email": "grace@example.com", "category name": "Books" },
          { name: "Desk", price: 99, "seller email": "nobody@example.com", "category name": "Books" },
        ]),
      );

      expect(shown.rowLabel).toBe("Record");
      expect(done.body.outcome).toMatchObject({ created: 1, rowLabel: "Record", skipped: [{ number: 2, issues: [{ field: "sellerId", message: 'No User has email "nobody@example.com"' }] }] });
      const users = await db.rows("User");
      const grace = users.find((u) => u.email === "grace@example.com")!;
      const [lamp] = await db.rows("Product");
      expect(lamp).toMatchObject({ name: "Lamp", sellerId: grace.id });
      expect(String(lamp.price)).toBe("10.5" + (orm === "prisma" ? "0" : ""));
    });

    test("a signed-out request can't read, preview or confirm an import", async () => {
      panel.state.signedIn = false;
      const file = csv("cats.csv", "name\nGames\n");
      const results = [
        await panel.client.fetchImportInfo("Category"),
        await panel.client.requestImportPreview("Category", file),
        await panel.client.requestImportCommit("Category", file, [{ column: "name", target: { field: "name" } }], [2], panel.client.newImportRequestId()),
      ];
      panel.state.signedIn = true;

      expect(results.map((r) => [r.status, r.error])).toEqual([
        [401, "Unauthorized"],
        [401, "Unauthorized"],
        [401, "Unauthorized"],
      ]);
      expect((await db.rows("Category")).map((c) => c.name)).toEqual(["Books"]);
    });

    test("the configured limits are enforced and shown", async () => {
      process.env.ACARAJE_IMPORT_MAX_ROWS = "1";
      try {
        const info = await panel.client.fetchImportInfo("Category");
        const res = await panel.client.requestImportPreview("Category", csv("cats.csv", "name\nGames\nToys\n"));

        expect(panel.client.describeLimits(info.body.limits)).toBe("CSV or JSON, up to 2 MB and 1 rows.");
        expect(res).toMatchObject({ ok: false, status: 413, code: "TOO_MANY_ROWS" });
      } finally {
        delete process.env.ACARAJE_IMPORT_MAX_ROWS;
      }
    });

    test("a write the database refuses rolls back the whole batch", async () => {
      const { shown, done } = await importFile("Category", csv("cats.csv", "name\nGames\nForbidden\n"));

      expect(shown.validation.validCount).toBe(2);
      expect(done).toMatchObject({ ok: false, status: 409, code: "WRITE_FAILED" });
      expect(panel.client.commitFailureView(done).title).toBe("Import rolled back");
      expect(done.error).toMatch(/^Row 3 couldn't be saved: .*The import was rolled back, so no records were created\.$/);
      expect((await db.rows("Category")).map((c) => c.name)).toEqual(["Books"]);
    });

    test("a retry after a dropped response shows the saved result instead of importing twice", async () => {
      const file = csv("cats.csv", "name\nGames\nToys\n");
      const requestId = panel.client.newImportRequestId();
      panel.state.dropNextCommitResponse = true;

      const dropped = await importFile("Category", file, requestId);
      const retry = await panel.client.requestImportCommit("Category", file, dropped.shown.mappings, dropped.shown.validation.validRows, requestId);

      expect(panel.client.commitFailureView(dropped.done).canRetry).toBe(true);
      expect(retry).toMatchObject({ ok: true, status: 200, body: { status: "replayed", outcome: { created: 2 } } });
      expect((await db.rows("Category")).map((c) => c.name)).toEqual(["Books", "Games", "Toys"]);
    });

    test("a file name imported in this session warns when chosen again, but not in a new session", async () => {
      const storage = memoryStorage();
      const sessionKey = (await panel.client.fetchImportInfo("Category")).body.sessionKey;
      panel.client.rememberImportedFile(storage, sessionKey, "cats.csv", "Category");

      panel.state.session = { ...panel.state.session, exp: panel.state.session.exp + 3600 };
      const nextSession = (await panel.client.fetchImportInfo("Category")).body.sessionKey;

      expect(panel.client.recentImportWarning(storage, sessionKey, "cats.csv")).toMatch(/^A file named cats\.csv was imported into Category 1 minute ago\./);
      expect(panel.client.recentImportWarning(storage, nextSession, "cats.csv")).toBeNull();
    });
  });

  describe("update-schema", () => {
    let customizedRoute = "";

    test("applies the schema change, keeping the protected route and the project's ledger model", async () => {
      customizedRoute = read(dir, crudRoute(api, "Category"));
      writeSchema(dir, orm, editedSchema(orm, read(dir, path.relative(dir, schemaFile(dir, orm)))));
      // Prisma: database behind, migration succeeds, database in sync afterwards.
      if (orm === "prisma") shellExitCodes.push(2, 0, 0);

      // Proceed without a dry run, then run (Prisma) or confirm (SQL) the migration.
      const run = await runCommand("update-schema", dir, { confirms: [true, true] });

      // On failure, shows what update-schema printed and why it stopped.
      expect([run.exitCodes, run.output.join("\n"), JSON.stringify(run.prompts.cancel.mock.calls)]).toEqual([[], expect.any(String), expect.any(String)]);
      expect(run.questions).toHaveLength(2);
      expect(read(dir, crudRoute(api, "Category"))).toBe(customizedRoute);
      expect(customizedRoute).toContain(CUSTOMIZATION.trim());
      const parsed = read(dir, "lib", "parsed-schema.ts");
      expect(parsed).toContain('"name": "Manufacturer"');
      // The ledger is no panel model (only the schema's raw text, kept verbatim, mentions it).
      expect(parsed).not.toContain(`"name": "${IMPORT_LEDGER_PRISMA_MODEL}"`);
      expect(parsed).not.toContain('"name": "acaraje_import_batches"');
      if (orm === "prisma") expect(read(dir, "prisma", "schema.prisma")).toContain(`model ${IMPORT_LEDGER_PRISMA_MODEL} {`);
    });

    test("running it again finds nothing to change: the ledger model isn't a schema change", async () => {
      const again = await runCommand("update-schema", dir);

      expect(again.exitCodes).toEqual([]);
      expect(again.output.join("\n")).toContain("The panel already matches the schema. Nothing changed.");
    });
  });

  describe("after the update", () => {
    beforeAll(open);
    afterAll(close);

    test("the new column is suggested and imported", async () => {
      const { shown, done } = await importFile("User", csv("users-v2.csv", "email,name,nickname\nmia@example.com,Mia,mimi\n"));

      expect(shown.mappings).toContainEqual({ column: "nickname", target: { field: "nickname" } });
      expect(done).toMatchObject({ ok: true, status: 201, body: { outcome: { created: 1 } } });
      expect((await db.rows("User")).find((u) => u.email === "mia@example.com")).toMatchObject({ nickname: "mimi" });
    });

    test("the new table takes imports, with retries still answered from the ledger", async () => {
      const file = json("makers.json", [{ country: "BR" }, { country: "PT" }]);
      const requestId = panel.client.newImportRequestId();

      const first = await importFile("Manufacturer", file, requestId);
      const retry = await panel.client.requestImportCommit("Manufacturer", file, first.shown.mappings, first.shown.validation.validRows, requestId);

      expect(first.done).toMatchObject({ ok: true, status: 201, body: { outcome: { created: 2 } } });
      expect(retry).toMatchObject({ ok: true, body: { status: "replayed", outcome: first.done.body.outcome } });
      expect((await db.rows("Manufacturer")).map((m) => m.country)).toEqual(["BR", "PT"]);
    });

    test("the protected table still imports through the regenerated import routes", async () => {
      const { done } = await importFile("Category", csv("cats-v2.csv", "name\nGarden\n"));

      expect(done).toMatchObject({ ok: true, status: 201 });
      expect((await db.rows("Category")).map((c) => c.name)).toEqual(["Books", "Garden"]);
    });
  });
});
