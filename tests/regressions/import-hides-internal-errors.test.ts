import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

// Regression (PR #20 audit, finding 7): the import routes sent raw error messages to the browser:
// the preview's and the confirmation's unexpected failures, and the database driver's message for
// a row the database refused. Driver errors can carry connection strings, hosts, SQL or schema
// internals. Known refusals must keep an actionable message (the row, and what kind of rule it
// broke); everything else answers a generic message and is logged on the server.

const SECRET = "connect ECONNREFUSED postgres://admin:hunter2@db.internal:5432/shop";
const schemaText = fs
  .readFileSync(path.join(__dirname, "..", "sampleDBs", "schema.sqlite.sql"), "utf-8")
  .replace('"stock" INTEGER NOT NULL DEFAULT 0,', '"stock" INTEGER NOT NULL DEFAULT 0 CHECK ("stock" >= 0),');
const tmpDirs: string[] = [];
let logged: unknown[][] = [];
let errorSpy: jest.SpyInstance;
beforeEach(() => {
  logged = [];
  errorSpy = jest.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args.map(String)));
});
afterEach(() => errorSpy.mockRestore());
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-errors-"));
tmpDirs.push(dir);
fs.writeFileSync(path.join(dir, "schema.sql"), schemaText);
const schema = sqlParser(path.join(dir, "schema.sql"), "Sqlite");
generateCRUD(schema, "pure-sql", "rest", dir);

/** A database client whose every use fails like an unreachable server. */
const unreachable = new Proxy(
  {},
  {
    get() {
      throw new Error(SECRET);
    },
  },
);

function routes(db: unknown) {
  const stubs = {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/auth/require-auth": { requireAuthResponse: async () => ({ session: { username: "admin", exp: 1 } }) },
    "@/lib/db": { db },
  };
  const preview = loadGeneratedModule(dir, "app/api/import/[model]/preview/route.ts", stubs);
  const commit = loadGeneratedModule(dir, "app/api/import/[model]/commit/route.ts", stubs);
  const form = (text: string, fileName: string, fields: Record<string, string>) => {
    const body = new FormData();
    body.set("file", new File([text], fileName));
    for (const [name, value] of Object.entries(fields)) body.set(name, value);
    return body;
  };
  const ctx = (model: string) => ({ params: Promise.resolve({ model }) });
  return {
    preview: (model: string, text: string) =>
      preview.POST(new Request("http://localhost/x", { method: "POST", body: form(text, "import.csv", {}) }), ctx(model)),
    commit: (model: string, text: string, fields: Record<string, string>) =>
      commit.POST(
        new Request("http://localhost/x", {
          method: "POST",
          headers: { "idempotency-key": "44444444-4444-4444-8444-444444444444" },
          body: form(text, "import.csv", fields),
        }),
        ctx(model),
      ),
  };
}

test("an unexpected preview failure answers a generic message and is logged on the server", async () => {
  const res = await routes(unreachable).preview("User", "email,name\nada@example.com,Ada\n");

  expect(res.status).toBe(500);
  expect(JSON.stringify(res.body)).not.toContain("hunter2");
  expect(res.body.error).toMatch(/check the server logs/);
  expect(JSON.stringify(logged)).toContain("hunter2");
});

test("an unexpected confirmation failure answers a generic message and is logged on the server", async () => {
  const res = await routes(unreachable).commit("User", "email,name\nada@example.com,Ada\n", {
    mappings: JSON.stringify([{ column: "email", target: { field: "email" } }]),
    preview: "0".repeat(64),
  });

  expect(res.status).toBe(500);
  expect(JSON.stringify(res.body)).not.toContain("hunter2");
  expect(res.body.error).toMatch(/retrying shows its result instead of importing twice/);
  expect(JSON.stringify(logged)).toContain("hunter2");
});

test("a row the database refuses is named with the kind of rule it broke, not the driver's message", async () => {
  const handle = createSqliteKysely(`${schemaText}INSERT INTO "User" ("email", "name") VALUES ('ada@example.com', 'Ada');
INSERT INTO "Category" ("name") VALUES ('Books');`);
  const api = routes(handle.db);
  const products = "name,price,stock,seller email,category name\nLamp,10,5,ada@example.com,Books\nDesk,99,-1,ada@example.com,Books\n";
  const shown = await api.preview("Product", products);

  const res = await api.commit("Product", products, { mappings: JSON.stringify(shown.body.mappings), preview: shown.body.previewToken });

  expect(res.status).toBe(409);
  expect(res.body).toMatchObject({ code: "WRITE_FAILED", row: 3 });
  expect(res.body.error).toBe(
    "Row 3 couldn't be saved: the database's check rule for this table refused one of its values. The import was rolled back, so no records were created.",
  );
  expect(JSON.stringify(logged)).toContain("CHECK constraint failed");
  handle.close();
});

test("refusals are recognized by code on every supported client, and nothing else leaks through", () => {
  const { refusalReason } = loadGeneratedModule(dir, "lib/import/store.ts", { "@/lib/db": { db: {} } });
  const coded = (code: string | number, field = "code") => Object.assign(new Error(SECRET), { [field]: code });

  expect(
    [
      coded("P2002"),
      coded("23503"),
      coded("ER_BAD_NULL_ERROR"),
      coded("SQLITE_CONSTRAINT_CHECK"),
      coded(275, "errcode"),
      coded("22001"),
      coded("ER_WARN_DATA_OUT_OF_RANGE"),
      coded("22P02"),
      Object.assign(new Error("wrapped"), { cause: coded("SQLITE_CONSTRAINT_UNIQUE") }),
    ].map(refusalReason),
  ).toEqual([
    "another record already has one of its unique values",
    "a record it refers to doesn't exist",
    "a column that requires a value got none",
    "the database's check rule for this table refused one of its values",
    "the database's check rule for this table refused one of its values",
    "a value is too long for its column",
    "a number is out of range for its column",
    "a value isn't in the format its column stores",
    "another record already has one of its unique values",
  ]);
  expect(refusalReason(new Error(SECRET))).toBe("the database refused it (the server log has the details)");
});
