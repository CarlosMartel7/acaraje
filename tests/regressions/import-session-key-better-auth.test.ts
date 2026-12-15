import fs from "fs";
import os from "os";
import path from "path";

import { withoutAuthModels } from "../../src/auth/panel-schema";
import { validateBetterAuth } from "../../src/auth/validate";
import { generateAuth } from "../../src/steps/generate-auth";
import { generateCRUD } from "../../src/steps/generate-crud";
import { generateSeeder } from "../../src/steps/generate-seeder";
import { PRISMA_STANDARD, SQLITE_STANDARD, authConfig, cleanupSchemas, parse } from "../helpers/better-auth-fixtures";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";
import { typeCheckBetterAuth } from "../helpers/type-check";

// Regression (merging develop's Better Auth sign-in into Data Import): the import info route keyed
// its "already imported" warning on the classic session's username and expiry. A Better Auth
// session has no expiry, so the key ignored sign-ins (username + "undefined") and the route didn't
// type-check against Better Auth's login check. The key must identify the sign-in in both modes.

type Orm = "prisma" | "pure-sql";
const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  cleanupSchemas();
});

/** A project table next to the four Better Auth models, so the panel has something to import into. */
const INVOICE_PRISMA = `\nmodel Invoice {\n  id    String @id @default(uuid())\n  total Int\n}\n`;
const INVOICE_SQLITE = `\nCREATE TABLE "Invoice" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "total" INTEGER NOT NULL\n);\n`;

/** A Better Auth panel with its sign-in and its CRUD code (Data Import included), as init generates them. */
function betterAuthPanel(orm: Orm): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-ba-import-"));
  tmpDirs.push(dir);
  const schema = orm === "prisma" ? parse(PRISMA_STANDARD + INVOICE_PRISMA, "prisma") : parse(SQLITE_STANDARD + INVOICE_SQLITE, "sqlite");
  const result = validateBetterAuth(authConfig({}, orm), schema, orm === "prisma" ? { orm } : { orm, provider: "sqlite" });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  const panel = withoutAuthModels(schema, result.resolved.config);
  if (!panel.ok) throw new Error(panel.issues.join("\n"));
  generateAuth(dir, { resolved: result.resolved, orm });
  generateCRUD(panel.schema, orm, "rest", dir);
  generateSeeder(panel.schema, "rest", dir);
  expect(panel.schema.models.map((m) => m.name)).toEqual(["Invoice"]);
  return dir;
}

test.each(["prisma", "pure-sql"] as const)("the import routes type-check against Better Auth's login check (%s)", (orm) => {
  expect(typeCheckBetterAuth(betterAuthPanel(orm))).toBe("");
});

test("each Better Auth sign-in gets its own session key, stable within the sign-in", async () => {
  const dir = betterAuthPanel("pure-sql");
  let session = { userId: "1", username: "root@example.com", hasAccess: true, sessionId: "session-a" };
  const info = loadGeneratedModule(dir, "app/api/import/[model]/route.ts", {
    "next/server": nextServerStub,
    "@/lib/auth/require-auth": { requireAuthResponse: async () => ({ session }) },
    "@/lib/db": { db: {} },
  });
  const model = "Invoice";
  const keyFor = async () => {
    const res = await info.GET(new Request("http://localhost/x"), { params: Promise.resolve({ model }) });
    expect(res).toMatchObject({ status: 200 });
    return res.body.sessionKey;
  };

  const first = await keyFor();
  expect(await keyFor()).toBe(first);
  session = { ...session, sessionId: "session-b" };
  expect(await keyFor()).not.toBe(first);
  expect(first).toMatch(/^[0-9a-f]{32}$/);
});
