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
import { importPanel, memoryStorage } from "./helpers/import-panel";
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

let restoreFetch = () => {};
afterEach(() => restoreFetch());

/**
 * A panel: the generated routes over a fresh database, reached through fetch like the browser
 * reaches them (see tests/helpers/import-panel.ts).
 */
function panel() {
  const database = createSqliteKysely(
    SCHEMA_SQL +
      `INSERT INTO "User" ("email", "name") VALUES ('ada@example.com', 'Ada');
INSERT INTO "Category" ("name") VALUES ('Books');`,
  );
  const { client, state, restore } = importPanel(appDir, { "@/lib/parsed-schema": { parsedSchema: schema }, "@/lib/db": { db: database.db } });
  restoreFetch = restore;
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
  const done = await client.requestImportCommit("User", file, shown.body, client.newImportRequestId());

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
  const done = await client.requestImportCommit("User", file, shown.body, client.newImportRequestId());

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

  const res = await client.requestImportCommit("User", file, shown.body, client.newImportRequestId());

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

  const res = await client.requestImportCommit("Product", file, shown.body, client.newImportRequestId());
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

  const dropped = await client.requestImportCommit("User", file, shown.body, requestId);
  const retried = await client.requestImportCommit("User", file, shown.body, requestId);

  expect(client.commitFailureView(dropped)).toMatchObject({ title: "The import may not have finished", canRetry: true });
  expect(retried).toMatchObject({ ok: true, status: 200, body: { status: "replayed" } });
  expect(retried.body.outcome.created).toBe(2);
  expect(state.commitIds).toEqual([requestId, requestId]);
  expect(await count("User")).toBe(3);
  close();
});

test("a preview answering after a newer one was requested is dropped, in whatever order they arrive", async () => {
  const { client, close } = panel();
  const previews = client.latestRequest();
  const shownFiles: string[] = [];
  // As the dialog does: each preview checks, once answered, that it is still the newest request.
  const preview = async (file: File, delay: number) => {
    const isLatest = previews.next();
    const res = await client.requestImportPreview("User", file);
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (isLatest()) shownFiles.push(res.body.fileName);
  };

  // A is chosen first but answers last.
  await Promise.all([preview(csv("a.csv", "email,name\na@example.com,A\n"), 20), preview(csv("b.csv", "email,name\nb@example.com,B\n"), 0)]);

  expect(shownFiles).toEqual(["b.csv"]);
  close();
});

test("confirming another file than the one previewed writes nothing and asks to review again", async () => {
  const { client, count, close } = panel();
  const shown = await client.requestImportPreview("User", csv("a.csv", "email,name\na@example.com,A\n"));

  const res = await client.requestImportCommit("User", csv("a.csv", "email,name\nb@example.com,B\n"), shown.body, client.newImportRequestId());

  expect(res).toMatchObject({ ok: false, status: 409, code: "PREVIEW_CHANGED" });
  expect(client.commitFailureView(res)).toMatchObject({ canRetry: false, canReview: true });
  expect(await count("User")).toBe(1);
  close();
});

test("the sample table shows a JSON number exactly as the file wrote it", async () => {
  const { client, close } = panel();
  const shown = await client.requestImportPreview("User", new File(['[{"email":"a@example.com","n":9007199254740993.01,"m":2}]'], "u.json"));
  const [row] = shown.body.sampleRows;

  expect([client.displayCell(row, "n"), client.displayCell(row, "m"), client.displayCell(row, "email"), client.displayCell(row, "x")]).toEqual([
    "9007199254740993.01",
    "2",
    "a@example.com",
    "",
  ]);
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

test("a confirmation that no longer matches the preview sends the user back to review it", () => {
  const { client, close } = panel();
  expect(client.commitFailureView({ ok: false, status: 409, code: "PREVIEW_CHANGED", error: "changed", body: {} })).toMatchObject({
    title: "This isn't the preview you reviewed",
    canReview: true,
    canRetry: false,
  });
  expect(client.commitFailureView({ ok: false, status: 422, code: "NOTHING_TO_IMPORT", error: "none", body: {} })).toMatchObject({
    title: "The data changed since the preview",
    canReview: true,
  });
  expect(client.commitFailureView({ ok: false, status: 409, code: "LEDGER_SETUP", error: "setup", body: { setup: "model X {}" } }).setup).toBe("model X {}");
  close();
});

describe("warning when a file name is imported again", () => {
  const HOUR = 60 * 60 * 1000;
  const T0 = Date.UTC(2026, 0, 10, 9, 0, 0);
  const { client, close } = panel();
  afterAll(() => close());

  test("warns in the same session within 24 hours, then stops", () => {
    const storage = memoryStorage();
    client.rememberImportedFile(storage, "session-a", "users.csv", "User", T0);

    expect(client.recentImportWarning(storage, "session-a", "users.csv", T0 + 2 * HOUR)).toBe(
      "A file named users.csv was imported into User 2 hours ago. Importing it again may create duplicate records; continue only if that's intended.",
    );
    expect(client.recentImportWarning(storage, "session-a", "users.csv", T0 + 5 * 60 * 1000)).toMatch(/into User 5 minutes ago/);
    expect(client.recentImportWarning(storage, "session-a", "users.csv", T0 + 24 * HOUR - 1)).not.toBeNull();
    expect(client.recentImportWarning(storage, "session-a", "users.csv", T0 + 24 * HOUR)).toBeNull();
  });

  test("doesn't warn for another file name or another session", () => {
    const storage = memoryStorage();
    client.rememberImportedFile(storage, "session-a", "users.csv", "User", T0);

    expect(client.recentImportWarning(storage, "session-a", "users-2.csv", T0 + HOUR)).toBeNull();
    expect(client.recentImportWarning(storage, "session-b", "users.csv", T0 + HOUR)).toBeNull();
  });

  test("a new import of the same name restarts its 24 hours, and stale entries are dropped", () => {
    const storage = memoryStorage();
    client.rememberImportedFile(storage, "session-a", "old.csv", "User", T0);
    client.rememberImportedFile(storage, "session-a", "users.csv", "User", T0);
    client.rememberImportedFile(storage, "session-a", "users.csv", "Category", T0 + 23 * HOUR);

    expect(client.recentImportWarning(storage, "session-a", "users.csv", T0 + 30 * HOUR)).toMatch(/into Category 7 hours ago/);
    expect(JSON.parse(storage.items.get("acaraje:recent-imports")!)).toEqual([
      { session: "session-a", fileName: "old.csv", model: "User", importedAt: T0 },
      { session: "session-a", fileName: "users.csv", model: "Category", importedAt: T0 + 23 * HOUR },
    ]);
    client.rememberImportedFile(storage, "session-b", "x.csv", "User", T0 + 30 * HOUR);
    expect(JSON.parse(storage.items.get("acaraje:recent-imports")!).map((e: any) => e.fileName)).toEqual(["x.csv"]);
  });

  test("unreadable or unwritable storage never breaks an import", () => {
    const broken = { getItem: () => "{not json", setItem: () => { throw new Error("QuotaExceededError"); } };
    expect(client.recentImportWarning(broken, "session-a", "users.csv", T0)).toBeNull();
    expect(() => client.rememberImportedFile(broken, "session-a", "users.csv", "User", T0)).not.toThrow();
  });
});

test("the session key is stable within a sign-in and differs across sign-ins, without exposing the user", async () => {
  const keyFor = async (session: { username: string; exp: number }) => {
    const info = loadGeneratedModule(appDir, "app/api/import/[model]/route.ts", {
      "next/server": nextServerStub,
      "@/lib/parsed-schema": { parsedSchema: schema },
      "@/lib/db": { db: {} },
      "@/lib/auth/require-auth": { requireAuthResponse: async () => ({ session }) },
    });
    return (await info.GET(new Request("http://localhost/api/import/User"), { params: Promise.resolve({ model: "User" }) })).body.sessionKey;
  };
  const first = await keyFor({ username: "admin", exp: 1_800_000_000 });

  expect(first).toMatch(/^[0-9a-f]{32}$/);
  expect(await keyFor({ username: "admin", exp: 1_800_000_000 })).toBe(first);
  expect(await keyFor({ username: "admin", exp: 1_800_000_500 })).not.toBe(first);
  expect(first).not.toContain("admin");
});
