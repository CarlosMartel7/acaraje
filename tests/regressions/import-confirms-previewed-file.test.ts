import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

// Regression (PR #20 audit, finding 1): the confirmation only compared which row numbers passed
// validation. A different file (or different data) with the same valid row numbers was written
// even though the user had reviewed another preview. A confirmation must be bound to the reviewed
// file, mappings and validated values.

const schemaText = fs.readFileSync(path.join(__dirname, "..", "sampleDBs", "schema.sqlite.sql"), "utf-8");
const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function panel() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-bound-"));
  tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, "schema.sql"), schemaText);
  const schema = sqlParser(path.join(dir, "schema.sql"), "Sqlite");
  generateCRUD(schema, "pure-sql", "rest", dir);

  const handle = createSqliteKysely(
    schemaText +
      `INSERT INTO "User" ("email", "name") VALUES ('ada@example.com', 'Ada');
INSERT INTO "Category" ("name") VALUES ('Books');`,
  );
  const stubs = {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/auth/require-auth": { requireAuthResponse: async () => ({ session: { username: "admin" } }) },
    "@/lib/db": { db: handle.db },
  };
  const preview = loadGeneratedModule(dir, "app/api/import/[model]/preview/route.ts", stubs);
  const commit = loadGeneratedModule(dir, "app/api/import/[model]/commit/route.ts", stubs);
  const form = (text: string, fields: Record<string, unknown>) => {
    const body = new FormData();
    body.set("file", new File([text], "import.csv"));
    for (const [name, value] of Object.entries(fields)) body.set(name, typeof value === "string" ? value : JSON.stringify(value));
    return body;
  };
  const ctx = (model: string) => ({ params: Promise.resolve({ model }) });
  return {
    db: handle.db,
    close: handle.close,
    preview: (model: string, text: string) =>
      preview.POST(new Request("http://localhost/x", { method: "POST", body: form(text, {}) }), ctx(model)),
    /** Confirms `shown` (a preview response body) while uploading `text`. */
    confirm: (model: string, requestId: string, text: string, shown: any) =>
      commit.POST(
        new Request("http://localhost/x", {
          method: "POST",
          headers: { "idempotency-key": requestId },
          body: form(text, { mappings: shown.mappings, preview: shown.previewToken }),
        }),
        ctx(model),
      ),
  };
}

test("a different file with the same valid row numbers isn't written under another file's preview", async () => {
  const api = panel();
  const reviewed = "email,name\ngrace@example.com,Grace\nalan@example.com,Alan\n";
  const sent = "email,name\nmallory@example.com,Mallory\neve@example.com,Eve\n";

  const shown = await api.preview("User", reviewed);
  expect(shown.body.validation.validRows).toEqual([2, 3]);
  const res = await api.confirm("User", "11111111-1111-4111-8111-111111111111", sent, shown.body);

  expect(res.status).toBe(409);
  expect(res.body.code).toBe("PREVIEW_CHANGED");
  const emails = (await api.db.selectFrom("User").select("email").execute()).map((u: any) => u.email);
  expect(emails).toEqual(["ada@example.com"]);
  api.close();
});

test("validated values that changed since the preview stop the confirmation, though the row numbers match", async () => {
  const api = panel();
  const products = "name,price,stock,seller email,category name\nLamp,10,5,ada@example.com,Books\n";

  const shown = await api.preview("Product", products);
  expect(shown.body.validation.validRows).toEqual([2]);
  // "Books" now names another record: the same row would be filed under a different category.
  await api.db.updateTable("Category").set({ name: "Old books" }).where("name", "=", "Books").execute();
  await api.db.insertInto("Category").values({ name: "Books" }).execute();
  const res = await api.confirm("Product", "22222222-2222-4222-8222-222222222222", products, shown.body);

  expect(res.status).toBe(409);
  expect(res.body.code).toBe("PREVIEW_CHANGED");
  expect(await api.db.selectFrom("Product").selectAll().execute()).toEqual([]);
  api.close();
});
