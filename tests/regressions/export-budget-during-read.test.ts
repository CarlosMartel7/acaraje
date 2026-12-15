/**
 * Regression (PR #18 audit, follow-up): the byte budget must be enforced while the database is
 * read, not after. Both adapters read the whole result in one query and only then measured it, so
 * a few huge records were all loaded into memory before the export was refused. Rows are now read
 * in batches sized from the budget left, inside one snapshot transaction (so batches can't shift
 * under concurrent writes), and the read stops as soon as the budget is passed.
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-budget-read-${label}-`));
  dirs.push(dir);
  return dir;
};

function exportRoute(orm: "prisma" | "pure-sql", source: string, client: Record<string, unknown>) {
  const schemaFile = path.join(tmp("schema"), orm === "prisma" ? "schema.prisma" : "schema.sql");
  fs.writeFileSync(schemaFile, source);
  const schema = orm === "prisma" ? prismaParser(schemaFile) : sqlParser(schemaFile, "Sqlite");
  const dir = tmp(orm);
  generateCRUD(schema, orm, "rest", dir);
  return loadGeneratedModule(dir, "app/api/export/[model]/route.ts", {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/auth/require-auth": { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) },
    ...client,
  });
}

const post = (route: any, model: string, body: unknown) => route.POST({ json: async () => body }, { params: Promise.resolve({ model }) });

const BUDGET = 64 * 1024;
const BIG = "x".repeat(40_000);
const env = process.env.ACARAJE_EXPORT_MAX_BYTES;
afterEach(() => {
  if (env === undefined) delete process.env.ACARAJE_EXPORT_MAX_BYTES;
  else process.env.ACARAJE_EXPORT_MAX_BYTES = env;
});

describe("Prisma", () => {
  const PRISMA = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Note {
  id    Int    @id @default(autoincrement())
  title String
  body  String
}
`;

  test("stops reading once the budget is passed: 50 records of 40 KB, a 64 KiB budget", async () => {
    process.env.ACARAJE_EXPORT_MAX_BYTES = String(BUDGET);
    const note = recordingDelegate(Array.from({ length: 50 }, (_, i) => ({ id: i + 1, title: `n${i}`, body: BIG })));
    const { client } = prismaClientStub({ note });

    const res = await post(exportRoute("prisma", PRISMA, { "@/lib/prisma": { prisma: client } }), "Note", { format: "csv", columns: "all" });

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: "byte-limit", details: { limit: BUDGET } });
    // Two records pass 64 KiB; the other 48 are never read.
    expect(note.fetched()).toBeLessThanOrEqual(2);
  });

  test("reads in batches, all in one repeatable-read transaction and in one total order", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({ id: i + 1, title: `n${i}`, body: "short" }));
    const note = recordingDelegate(rows);
    const { client, transactions } = prismaClientStub({ note });

    const res: Response = await post(exportRoute("prisma", PRISMA, { "@/lib/prisma": { prisma: client } }), "Note", {
      format: "json",
      columns: "all",
      sortField: "title",
      sortOrder: "asc",
    });

    expect(res.status).toBe(200);
    expect(JSON.parse(Buffer.from(await res.arrayBuffer()).toString("utf-8"))).toHaveLength(1200);
    expect(transactions).toEqual([expect.objectContaining({ isolationLevel: "RepeatableRead" })]);
    expect(note.calls.findMany.length).toBeGreaterThan(1);
    for (const call of note.calls.findMany) expect(call.orderBy).toEqual([{ title: "asc" }, { id: "asc" }]);
    expect(note.fetched()).toBe(1200);
  });
});

describe("pure SQL (SQLite)", () => {
  const SQL = `
CREATE TABLE "Note" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "body" TEXT
);

CREATE TABLE "Line" (
  "orderId" INTEGER NOT NULL,
  "position" INTEGER NOT NULL,
  "sku" TEXT NOT NULL,
  PRIMARY KEY ("orderId", "position")
);

CREATE TABLE "Log" (
  "level" TEXT NOT NULL,
  "message" TEXT NOT NULL
);
`;
  const { db, close } = createSqliteKysely(SQL);
  afterAll(close);
  // Counts every row a query hands back, the count query included.
  let fetched = 0;
  const counted = db.withPlugin({
    transformQuery: (args: any) => args.node,
    transformResult: async (args: any) => ((fetched += args.result.rows.length), args.result),
  });
  const route = exportRoute("pure-sql", SQL, { "@/lib/db": { db: counted } });

  beforeAll(async () => {
    await db.insertInto("Note").values(Array.from({ length: 50 }, () => ({ body: BIG }))).execute();
    // A composite key and a sort with many ties: batches must still cover every row exactly once.
    await db
      .insertInto("Line")
      .values(Array.from({ length: 1200 }, (_, i) => ({ orderId: Math.floor(i / 10), position: i % 10, sku: i % 3 === 0 ? "A" : "B" })))
      .execute();
    // No key at all, and many rows identical in every column.
    await db
      .insertInto("Log")
      .values(Array.from({ length: 1200 }, (_, i) => ({ level: ["info", "warn", "error"][i % 3], message: `m${i % 4}` })))
      .execute();
  });

  test("stops reading once the budget is passed: 50 records of 40 KB, a 64 KiB budget", async () => {
    process.env.ACARAJE_EXPORT_MAX_BYTES = String(BUDGET);
    fetched = 0;

    const res = await post(route, "Note", { format: "csv" });

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: "byte-limit", details: { limit: BUDGET } });
    // The count's one row, then two records.
    expect(fetched).toBeLessThanOrEqual(3);
  });

  test("batches over a composite key and tied sort values return every row once, in order", async () => {
    const res: Response = await post(route, "Line", { format: "json", columns: "all", sortField: "sku", sortOrder: "asc" });

    expect(res.status).toBe(200);
    const records: { orderId: number; position: number; sku: string }[] = JSON.parse(Buffer.from(await res.arrayBuffer()).toString("utf-8"));
    expect(records).toHaveLength(1200);
    expect(new Set(records.map((r) => `${r.orderId}:${r.position}`)).size).toBe(1200);
    expect(records.map((r) => r.sku)).toEqual([...records.map((r) => r.sku)].sort());
  });

  test("a table without a key is read in an order over all its columns, every row once", async () => {
    const res: Response = await post(route, "Log", { format: "json", columns: "all" });

    expect(res.status).toBe(200);
    const records: { level: string; message: string }[] = JSON.parse(Buffer.from(await res.arrayBuffer()).toString("utf-8"));
    const tally = (rows: { level: string; message: string }[]) =>
      rows.reduce<Record<string, number>>((acc, r) => ((acc[r.level + "/" + r.message] = (acc[r.level + "/" + r.message] ?? 0) + 1), acc), {});
    const expected = Array.from({ length: 1200 }, (_, i) => ({ level: ["info", "warn", "error"][i % 3], message: `m${i % 4}` }));
    expect(tally(records)).toEqual(tally(expected));
  });
});
