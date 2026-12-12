/**
 * The export download route (app/api/export/[model]/route.ts), loaded from freshly generated apps
 * and called directly: against a real in-memory SQLite database (pure SQL) and a recording Prisma
 * delegate. Covers the session check, validation, previews, every format and every refusal.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { strFromU8, unzipSync } from "fflate";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";
import { prismaClientStub, recordingDelegate } from "./helpers/prisma-export-stub";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

const authorized = { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) };
const unauthorized = {
  requireAuthResponse: async () => ({ error: { status: 401, body: { error: "Unauthorized" } } }),
};

function generate(orm: "prisma" | "pure-sql", schema: PrismaSchema.ParsedSchema, api: "rest" | "trpc") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-export-route-${orm}-${api}-`));
  tmpDirs.push(dir);
  generateCRUD(schema, orm, api, dir);
  return (stubs: Record<string, unknown>) =>
    loadGeneratedModule(dir, "app/api/export/[model]/route.ts", {
      "next/server": nextServerStub,
      "@/lib/parsed-schema": { parsedSchema: schema },
      "@/lib/auth/require-auth": authorized,
      ...stubs,
    });
}

/** The response body as UTF-8 text, byte for byte (Response.text() would drop the BOM). */
async function bodyText(res: Response): Promise<string> {
  return Buffer.from(await res.arrayBuffer()).toString("utf-8");
}

/** Calls POST /api/export/<model> with a JSON body (or a body that fails to parse). */
function post(route: any, model: string, body: unknown) {
  const req = { json: async () => (body instanceof Error ? Promise.reject(body) : body) };
  return route.POST(req, { params: Promise.resolve({ model }) });
}

const SQL = `
CREATE TABLE "Member" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "bio" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`;

describe("pure SQL panel", () => {
  const schemaFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-export-route-schema-")), "schema.sql");
  tmpDirs.push(path.dirname(schemaFile));
  fs.writeFileSync(schemaFile, SQL);
  const schema = sqlParser(schemaFile, "Sqlite");
  const { db, close } = createSqliteKysely(SQL);
  afterAll(close);
  const env = process.env.ACARAJE_EXPORT_MAX_ROWS;
  afterEach(() => {
    if (env === undefined) delete process.env.ACARAJE_EXPORT_MAX_ROWS;
    else process.env.ACARAJE_EXPORT_MAX_ROWS = env;
  });

  beforeAll(async () => {
    await db
      .insertInto("Member")
      .values([
        { name: "Ana", passwordHash: "h1", bio: "x".repeat(40_000), createdAt: "2026-03-10 14:30:00" },
        { name: "Bruno, Jr.", passwordHash: "h2", bio: null, createdAt: "2026-03-11 09:00:00" },
        { name: "Carla", passwordHash: "h3", bio: "hi", createdAt: "2026-03-12 10:00:00" },
      ])
      .execute();
  });

  // The route is the same file in both API layers.
  describe.each(["rest", "trpc"] as const)("%s", (api) => {
    const route = generate("pure-sql", schema, api)({ "@/lib/db": { db } });

    test("downloads a complete CSV with the filtered rows, in order, and its row count", async () => {
      const res: Response = await post(route, "member", {
        format: "csv",
        filters: [{ field: "name", operator: "contains", value: "r" }],
        sortField: "name",
        sortOrder: "asc",
      });

      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
      expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="Member-\d{4}-\d{2}-\d{2}\.csv"$/);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("X-Export-Row-Count")).toBe("2");
      expect(await bodyText(res)).toBe(
        '﻿id,name,bio,createdAt\r\n2,"Bruno, Jr.",,2026-03-11T09:00:00\r\n3,Carla,hi,2026-03-12T10:00:00\r\n',
      );
    });

    test("downloads JSON with stable keys", async () => {
      const res: Response = await post(route, "Member", { format: "json", search: "Carla" });

      expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
      expect(JSON.parse(await bodyText(res))).toEqual([{ id: 3, name: "Carla", bio: "hi", createdAt: "2026-03-12T10:00:00" }]);
    });

    test("a CSV holds the table's shown columns in its order, and refuses one it can't export", async () => {
      const res: Response = await post(route, "Member", { format: "csv", columnKeys: ["name", "id"], sortField: "id", sortOrder: "asc" });
      expect(res.status).toBe(200);
      expect(await bodyText(res)).toBe('\uFEFFname,id\r\nAna,1\r\n"Bruno, Jr.",2\r\nCarla,3\r\n');

      const refused = await post(route, "Member", { format: "csv", columnKeys: ["name", "passwordHash"] });
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({ code: "invalid-request" });
      expect(refused.body.error).toMatch(/"passwordHash" is not a column Member can export/);
    });

    test("downloads an XLSX workbook named after the model", async () => {
      const res: Response = await post(route, "Member", { format: "xlsx", search: "Bruno" });

      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
      expect(strFromU8(files["xl/workbook.xml"])).toContain('<sheet name="Member"');
      expect(strFromU8(files["xl/worksheets/sheet1.xml"])).toContain("Bruno, Jr.");
    });

    test("refuses an XLSX with a cell Excel can't hold, naming the column", async () => {
      const res = await post(route, "Member", { format: "xlsx" });

      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ code: "cell-too-large", details: { column: "bio", row: expect.any(Number) } });
      expect(res.body.error).toMatch(/CSV or JSON/);
    });

    test("previews the matching count and the limit without generating a file", async () => {
      process.env.ACARAJE_EXPORT_MAX_ROWS = "2";
      const empty = await post(route, "Member", { format: "csv", preview: true, search: "nobody" });
      const all = await post(route, "Member", { format: "csv", preview: true });

      expect(empty).toEqual({ status: 200, body: { matching: 0, limit: 2 } });
      expect(all).toEqual({ status: 200, body: { matching: 3, limit: 2 } });
    });

    test("refuses a result over the configured limit", async () => {
      process.env.ACARAJE_EXPORT_MAX_ROWS = "2";
      const res = await post(route, "Member", { format: "csv" });

      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ code: "row-limit", details: { matching: 3, limit: 2 } });
    });

    test("an empty result is a valid file", async () => {
      const csv: Response = await post(route, "Member", { format: "csv", search: "nobody" });
      const json: Response = await post(route, "Member", { format: "json", search: "nobody" });

      expect(csv.headers.get("X-Export-Row-Count")).toBe("0");
      expect(await bodyText(csv)).toBe("﻿id,name,bio,createdAt\r\n");
      expect(await bodyText(json)).toBe("[]");
    });

    test("reports a misconfigured limit instead of guessing", async () => {
      process.env.ACARAJE_EXPORT_MAX_ROWS = "many";
      const res = await post(route, "Member", { format: "csv" });

      expect(res.status).toBe(500);
      expect(res.body).toMatchObject({ code: "misconfigured", error: expect.stringContaining("ACARAJE_EXPORT_MAX_ROWS") });
    });

    test.each([
      [new Error("bad json"), /JSON body/],
      [{ format: "pdf" }, /format/],
      [{ format: "csv", columns: "all", filters: [{ field: "passwordHash", operator: "equals", value: "h1" }] }, /passwordHash/],
    ])("rejects %p with 400", async (body, message) => {
      const res = await post(route, "Member", body);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: "invalid-request", error: expect.stringMatching(message) });
    });

    test("rejects an unknown model with 400", async () => {
      const res = await post(route, "Nope", { format: "csv" });
      expect(res).toEqual({ status: 400, body: { error: "Unknown model Nope", code: "invalid-request" } });
    });
  });

  test("answers 401 without a session, before reading the request", async () => {
    const route = generate("pure-sql", schema, "rest")({ "@/lib/db": { db }, "@/lib/auth/require-auth": unauthorized });
    let read = false;
    const res = await route.POST({ json: async () => ((read = true), { format: "csv" }) }, { params: Promise.resolve({ model: "Member" }) });

    expect(res.status).toBe(401);
    expect(read).toBe(false);
  });
});

describe("Prisma panel", () => {
  const schema = prismaParser(path.join(__dirname, "sampleDBs", "schema.prisma"));
  const orderItem = recordingDelegate([{ id: "3f2b8c1e-9d4a-4e7b-b6a1-0c5d000000ab", quantity: 2 }]);
  const route = generate("prisma", schema, "trpc")({ "@/lib/prisma": { prisma: prismaClientStub({ orderItem }).client } });

  test("reads through the model's Prisma delegate and shortens UUIDs by default", async () => {
    const res: Response = await post(route, "OrderItem", { format: "json", columns: "all" });

    expect(res.status).toBe(200);
    expect(orderItem.calls.findMany[0].select).toEqual({ id: true, orderId: true, productId: true, quantity: true, price: true });
    expect(JSON.parse(await bodyText(res))).toEqual([{ id: "000000ab", orderId: null, productId: null, quantity: 2, price: null }]);
  });

  test("exports full UUIDs when asked", async () => {
    const res: Response = await post(route, "OrderItem", { format: "csv", uuidSuffix: false });
    expect((await bodyText(res)).split("\r\n")[1]).toBe("3f2b8c1e-9d4a-4e7b-b6a1-0c5d000000ab,,,2,");
  });
});
