/**
 * The import dialog's rules (lib/import/client.ts), driven against the generated import routes over
 * a real in-memory SQLite database: fetch is routed to the route handlers, so each flow the dialog
 * goes through (valid, mixed, nothing to import, session ended, rolled back, dropped response) is
 * the panel's own code end to end, minus the rendering.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { sqlParser } from "../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

const SAMPLE_SQL = fs.readFileSync(path.join(__dirname, "sampleDBs", "schema.sqlite.sql"), "utf-8");
// Product.stock gets a CHECK constraint validation can't see, to make a write fail mid-batch.
const SCHEMA_SQL = SAMPLE_SQL.replace('"stock" INTEGER NOT NULL DEFAULT 0,', '"stock" INTEGER NOT NULL DEFAULT 0 CHECK ("stock" >= 0),');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-client-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
fs.writeFileSync(path.join(tmp, "schema.sql"), SCHEMA_SQL);
const schema = sqlParser(path.join(tmp, "schema.sql"), "Sqlite");
const appDir = path.join(tmp, "app");
fs.mkdirSync(appDir);
generateCRUD(schema, "pure-sql", "rest", appDir);

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

/**
 * A panel: the generated routes over a fresh database, reached through fetch like the browser
 * reaches them. `dropNextCommitResponse` lets the next confirmation commit and then fails the
 * request as if the connection dropped.
 */
function panel() {
  const database = createSqliteKysely(
    SCHEMA_SQL +
      `INSERT INTO "User" ("email", "name") VALUES ('ada@example.com', 'Ada');
INSERT INTO "Category" ("name") VALUES ('Books');`,
  );
  const state = { signedIn: true, dropNextCommitResponse: false, commitIds: [] as string[] };
  const stubs = {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/db": { db: database.db },
    "@/lib/auth/require-auth": {
      requireAuthResponse: async () =>
        state.signedIn ? { session: { username: "admin" } } : { error: { status: 401, body: { error: "Unauthorized" } } },
    },
  };
  const info = loadGeneratedModule(appDir, "app/api/import/[model]/route.ts", stubs);
  const preview = loadGeneratedModule(appDir, "app/api/import/[model]/preview/route.ts", stubs);
  const commit = loadGeneratedModule(appDir, "app/api/import/[model]/commit/route.ts", stubs);
  const client = loadGeneratedModule(appDir, "lib/import/client.ts", stubs);

  global.fetch = (async (url: string, init: RequestInit = {}) => {
    const [, model, action] = url.match(/^\/api\/import\/([^/]+)(?:\/(\w+))?$/)!;
    const req = new Request(`http://localhost${url}`, init);
    const ctx = { params: Promise.resolve({ model: decodeURIComponent(model) }) };
    let res: { status: number; body: unknown };
    if (!action) res = await info.GET(req, ctx);
    else if (action === "preview") res = await preview.POST(req, ctx);
    else {
      state.commitIds.push(req.headers.get("idempotency-key")!);
      res = await commit.POST(req, ctx);
      if (state.dropNextCommitResponse) {
        state.dropNextCommitResponse = false;
        throw new TypeError("Failed to fetch");
      }
    }
    return new Response(JSON.stringify(res.body), { status: res.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  const count = async (table: string) => {
    const row: any = await database.db.selectFrom(table).select((eb: any) => eb.fn.countAll().as("n")).executeTakeFirst();
    return Number(row.n);
  };
  return { client, state, count, close: database.close };
}

const csv = (name: string, text: string) => new File([text], name, { type: "text/csv" });
const usersCsv = "email,name,role\ngrace@example.com,Grace,\nada@example.com,Ada again,\nalan@example.com,Alan,ADMIN\n";

test("the Import action knows whether a table takes imports before a file is chosen", async () => {
  const { client, close } = panel();

  const user = await client.fetchImportInfo("User");
  const unknown = await client.fetchImportInfo("Nope");

  expect(user.ok).toBe(true);
  expect(user.body).toMatchObject({ model: "User", importable: true, reason: null, ledgerSetup: null });
  expect(client.describeLimits(user.body.limits)).toBe("CSV or JSON, up to 2 MB and 10,000 rows.");
  expect(unknown).toMatchObject({ ok: false, status: 404, error: 'Unknown model "Nope"' });
  close();
});

test("mixed file: the preview lists every rejected row, and confirming creates only the valid ones", async () => {
  const { client, count, close } = panel();
  const file = csv("users.csv", usersCsv);

  const shown = await client.requestImportPreview("User", file);
  const action = client.confirmAction(shown.body);
  const rejected = client.rejectedRowViews(shown.body.validation.rejected, shown.body.fields, shown.body.rowLabel);
  const done = await client.requestImportCommit("User", file, shown.body.mappings, shown.body.validation.validRows, client.newImportRequestId());

  expect(shown.body.sampleRows).toHaveLength(3);
  expect(action).toEqual({
    enabled: true,
    label: "Import 2 rows",
    note: "Only the 2 valid rows will be created in User; the 1 rejected row will be skipped.",
  });
  expect(rejected).toEqual([{ key: 3, title: "Row 3", issues: [{ field: "Email", column: null, message: 'Email "ada@example.com" already exists' }] }]);
  expect(done).toMatchObject({ ok: true, status: 201, body: { status: "committed" } });
  expect(client.outcomeSummary(done.body.outcome)).toEqual({
    headline: "Created 2 records in User",
    detail: "1 row of users.csv skipped, listed below. Nothing else was changed.",
  });
  expect(await count("User")).toBe(3);
  close();
});

test("valid file: every row is created", async () => {
  const { client, count, close } = panel();
  const file = csv("users.csv", "email,name\ngrace@example.com,Grace\n");

  const shown = await client.requestImportPreview("User", file);
  const done = await client.requestImportCommit("User", file, shown.body.mappings, shown.body.validation.validRows, client.newImportRequestId());

  expect(client.confirmAction(shown.body)).toMatchObject({ enabled: true, label: "Import 1 row", note: "Every row will be created in User." });
  expect(client.outcomeSummary(done.body.outcome).detail).toBe("Every row of users.csv was imported.");
  expect(await count("User")).toBe(2);
  close();
});

test("nothing valid: confirmation is disabled and the reasons are listed", async () => {
  const { client, close } = panel();

  const shown = await client.requestImportPreview("User", csv("users.csv", "name\nNo email\n"));

  expect(client.confirmAction(shown.body)).toEqual({
    enabled: false,
    label: "Nothing to import",
    note: "No row can be imported. Fix the file or the mappings and preview again.",
  });
  expect(shown.body.validation.missingRequired).toEqual(["email"]);
  expect(client.rejectedRowViews(shown.body.validation.rejected, shown.body.fields, "Row")[0].issues).toEqual([
    { field: "Email", column: null, message: "Email needs a value, and no file column is mapped to it" },
  ]);
  close();
});

test("an edited mapping is previewed again with the edit, and the target leaves its old column", async () => {
  const { client, close } = panel();
  const file = csv("users.csv", "mail,full name\ngrace@example.com,Grace\n");
  const first = await client.requestImportPreview("User", file);
  const emailKey = client.targetOptions(first.body.fields).find((o: any) => o.label === "Email (required)").key;

  const nameKey = client.targetOptions(first.body.fields).find((o: any) => o.label.startsWith("Name")).key;

  const edited = client.remap(client.remap(first.body.mappings, "mail", client.targetFromKey(emailKey)), "full name", client.targetFromKey(nameKey));
  const moved = client.remap(edited, "full name", client.targetFromKey(emailKey));
  const second = await client.requestImportPreview("User", file, edited);

  expect(first.body.validation.validCount).toBe(0);
  expect(edited).toContainEqual({ column: "mail", target: { field: "email" } });
  expect(moved).toEqual([
    { column: "mail", target: null },
    { column: "full name", target: { field: "email" } },
  ]);
  expect(second.body.validation).toMatchObject({ validCount: 1, validRows: [2] });
  close();
});

test("a session that ended before confirming writes nothing and says so", async () => {
  const { client, state, count, close } = panel();
  const file = csv("users.csv", usersCsv);
  const shown = await client.requestImportPreview("User", file);
  state.signedIn = false;

  const res = await client.requestImportCommit("User", file, shown.body.mappings, shown.body.validation.validRows, client.newImportRequestId());

  expect(res).toMatchObject({ ok: false, status: 401 });
  expect(client.commitFailureView(res)).toEqual({
    title: "Your session has ended",
    message: "Sign in again, then import the file again. Nothing was written.",
    canRetry: false,
    canReview: false,
    setup: null,
  });
  expect(await count("User")).toBe(1);
  close();
});

test("a rolled-back batch is reported with its row and nothing is created", async () => {
  const { client, count, close } = panel();
  const file = csv("products.csv", "name,price,stock,seller email,category name\nLamp,10,5,ada@example.com,Books\nDesk,99,-1,ada@example.com,Books\n");
  const shown = await client.requestImportPreview("Product", file);

  const res = await client.requestImportCommit("Product", file, shown.body.mappings, shown.body.validation.validRows, client.newImportRequestId());
  const view = client.commitFailureView(res);

  expect(view).toMatchObject({ title: "Import rolled back", canRetry: false, canReview: true });
  expect(view.message).toMatch(/^Row 3 couldn't be saved: .*The import was rolled back, so no records were created\.$/);
  expect(await count("Product")).toBe(0);
  close();
});

test("after a dropped response, Try again resends the same request id and shows the saved result", async () => {
  const { client, state, count, close } = panel();
  const file = csv("users.csv", usersCsv);
  const shown = await client.requestImportPreview("User", file);
  const requestId = client.newImportRequestId();
  state.dropNextCommitResponse = true;

  const dropped = await client.requestImportCommit("User", file, shown.body.mappings, shown.body.validation.validRows, requestId);
  const retried = await client.requestImportCommit("User", file, shown.body.mappings, shown.body.validation.validRows, requestId);

  expect(client.commitFailureView(dropped)).toMatchObject({ title: "The import may not have finished", canRetry: true });
  expect(retried).toMatchObject({ ok: true, status: 200, body: { status: "replayed" } });
  expect(retried.body.outcome.created).toBe(2);
  expect(state.commitIds).toEqual([requestId, requestId]);
  expect(await count("User")).toBe(3);
  close();
});

test("request ids are accepted by the ledger, and differ per confirmation", () => {
  const { client, close } = panel();
  const ledger = loadGeneratedModule(appDir, "lib/import/ledger.ts", { "@/lib/db": { db: {} } });
  const a = client.newImportRequestId();
  expect(ledger.isImportRequestId(a)).toBe(true);
  expect(client.newImportRequestId()).not.toBe(a);
  close();
});

test("data that changed since the preview sends the user back to review it", () => {
  const { client, close } = panel();
  expect(client.commitFailureView({ ok: false, status: 409, code: "PREVIEW_CHANGED", error: "changed", body: {} })).toMatchObject({
    title: "The data changed since the preview",
    canReview: true,
    canRetry: false,
  });
  expect(client.commitFailureView({ ok: false, status: 409, code: "LEDGER_SETUP", error: "setup", body: { setup: "model X {}" } }).setup).toBe("model X {}");
  close();
});
