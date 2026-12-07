import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

// Regression (PR #20 audit, finding 5): every row sharing a unique value listed all the other
// matching row numbers, so the preview response grew with the square of the duplicates: a file
// well within the limits could produce a response of many megabytes. Each rejection must stay
// short however many rows share the value.

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

test("a preview of many rows sharing one unique value stays a few hundred bytes per row", async () => {
  const schemaText = fs.readFileSync(path.join(__dirname, "..", "sampleDBs", "schema.sqlite.sql"), "utf-8");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-duplicates-"));
  tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, "schema.sql"), schemaText);
  const schema = sqlParser(path.join(dir, "schema.sql"), "Sqlite");
  generateCRUD(schema, "pure-sql", "rest", dir);
  const handle = createSqliteKysely(schemaText);
  const preview = loadGeneratedModule(dir, "app/api/import/[model]/preview/route.ts", {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/auth/require-auth": { requireAuthResponse: async () => ({ session: { username: "admin" } }) },
    "@/lib/db": { db: handle.db },
  });

  const duplicates = 2000;
  const body = new FormData();
  body.set("file", new File([`email,name\n${"same@example.com,Same\n".repeat(duplicates)}`], "users.csv"));
  const res = await preview.POST(new Request("http://localhost/x", { method: "POST", body }), { params: Promise.resolve({ model: "User" }) });

  expect(res.status).toBe(200);
  expect(res.body.validation.rejectedCount).toBe(duplicates);
  expect(JSON.stringify(res.body.validation).length).toBeLessThan(duplicates * 300);
  // Each row still names some of the rows it clashes with, and how many more there are.
  expect(res.body.validation.rejected[0].issues[0].message).toMatch(/^Email "same@example\.com" is also in rows 3, 4, 5 and 1,996 more of this file$/);
  handle.close();
});
