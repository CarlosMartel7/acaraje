/**
 * Regression (PR #18 audit): an export must stay within a byte budget, not just the row limit.
 * The route loaded every selected value and built the whole file in memory, so a few records with
 * large text or attachments could use any amount of memory below the row cap. Now the rows read
 * and the file generated are both counted against ACARAJE_EXPORT_MAX_BYTES, and an export over it
 * is refused with a clear message before any file is offered.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";
import { prismaClientStub, recordingDelegate } from "../helpers/prisma-export-stub";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
const tmp = (label: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-byte-budget-${label}-`));
  dirs.push(dir);
  return dir;
};

const authorized = { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) };

function exportRoute(orm: "prisma" | "pure-sql", source: string, client: Record<string, unknown>) {
  const schemaFile = path.join(tmp("schema"), orm === "prisma" ? "schema.prisma" : "schema.sql");
  fs.writeFileSync(schemaFile, source);
  const schema = orm === "prisma" ? prismaParser(schemaFile) : sqlParser(schemaFile, "Sqlite");
  const dir = tmp(orm);
  generateCRUD(schema, orm, "rest", dir);
  return loadGeneratedModule(dir, "app/api/export/[model]/route.ts", {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/auth/require-auth": authorized,
    ...client,
  });
}

function post(route: any, model: string, body: unknown) {
  return route.POST({ json: async () => body }, { params: Promise.resolve({ model }) });
}

const BUDGET = 64 * 1024;
const env = process.env.ACARAJE_EXPORT_MAX_BYTES;
beforeEach(() => {
  process.env.ACARAJE_EXPORT_MAX_BYTES = String(BUDGET);
});
afterEach(() => {
  if (env === undefined) delete process.env.ACARAJE_EXPORT_MAX_BYTES;
  else process.env.ACARAJE_EXPORT_MAX_BYTES = env;
});

const SQL = `
CREATE TABLE "Big" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "body" TEXT
);

CREATE TABLE "Small" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "note" TEXT
);
`;

describe("pure SQL panel", () => {
  const { db, close } = createSqliteKysely(SQL);
  afterAll(close);
  const route = exportRoute("pure-sql", SQL, { "@/lib/db": { db } });

  beforeAll(async () => {
    // Three records, far below the row limit, holding 120 KB of text between them.
    await db.insertInto("Big").values([1, 2, 3].map(() => ({ body: "x".repeat(40_000) }))).execute();
    // A thousand small records: about 9 KB read.
    await db.insertInto("Small").values(Array.from({ length: 1000 }, () => ({ note: "a" }))).execute();
  });

  test.each(["csv", "json", "xlsx"])("a few large records over the budget are refused as %s, with no file", async (format) => {
    const res = await post(route, "Big", { format });

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: "byte-limit", details: { limit: BUDGET } });
    expect(res.body.error).toMatch(/64 KiB/);
    expect(res.body.error).toMatch(/fewer columns|refine the filters/i);
  });

  test.each(["csv", "json"])("many small records within the budget export as %s", async (format) => {
    const res: Response = await post(route, "Small", { format });

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Export-Row-Count")).toBe("1000");
  });

  test("the generated file counts too: the same small records make a workbook larger than the budget", async () => {
    const res = await post(route, "Small", { format: "xlsx" });

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: "byte-limit", details: { limit: BUDGET } });
  });

  test("a budget that isn't a positive whole number is a configuration error", async () => {
    process.env.ACARAJE_EXPORT_MAX_BYTES = "lots";
    const res = await post(route, "Small", { format: "csv" });

    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ code: "misconfigured", error: expect.stringContaining("ACARAJE_EXPORT_MAX_BYTES") });
  });
});

test("Prisma: two large attachments over the budget are refused before a file is generated", async () => {
  const PRISMA = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Attachment {
  id    Int    @id @default(autoincrement())
  name  String
  data  Bytes
}
`;
  const rows = [1, 2].map((id) => ({ id, name: `file-${id}`, data: new Uint8Array(40_000) }));
  const attachment = recordingDelegate(rows);
  const route = exportRoute("prisma", PRISMA, { "@/lib/prisma": { prisma: prismaClientStub({ attachment }).client } });

  const res = await post(route, "Attachment", { format: "json", columns: "all" });

  expect(res.status).toBe(422);
  expect(res.body).toMatchObject({ code: "byte-limit", details: { limit: BUDGET } });
});
