/**
 * Data Export in generated panels, end to end: for every combination of schema input and API
 * layer, a panel generated as `acaraje init` leaves it serves exports through its own files
 * (lib/parsed-schema.ts included, nothing stubbed but the database client and the session), keeps
 * serving them correctly after `acaraje update-schema` applies a schema change, and refuses them
 * without a session. Pure-SQL panels export from a real in-memory SQLite database. A wide result at
 * the default row limit is exported in every format.
 */
import fs from "fs";
import path from "path";
import { strFromU8, unzipSync } from "fflate";

import { ApiLayer } from "../src/shared/api-layer";
import writeProxy from "../templates/config/proxy";
import { cleanupProjects, generatedProject, sampleSchema, writeSchema } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";
import { runCommand } from "./helpers/run-command";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

// Only the commands update-schema runs in the project (database check, `prisma generate`) are
// stubbed to succeed, as in tests/generated-panel-typecheck.test.ts.
jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execSync: jest.fn(),
  spawnSync: jest.fn(() => ({ status: 0, stdout: "", stderr: "" })),
}));
jest.setTimeout(120000);

afterAll(cleanupProjects);

type Orm = "prisma" | "pure-sql";

const authorized = { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) };

/** The panel's export route, loaded from its own files. */
function exportRoute(dir: string, client: Record<string, unknown>) {
  return loadGeneratedModule(dir, "app/api/export/[model]/route.ts", {
    "next/server": nextServerStub,
    "@/lib/auth/require-auth": authorized,
    ...client,
  });
}

function post(route: any, model: string, body: unknown) {
  return route.POST({ json: async () => body }, { params: Promise.resolve({ model }) });
}

async function bodyText(res: Response): Promise<string> {
  return Buffer.from(await res.arrayBuffer()).toString("utf-8");
}

/** The panel's raw SQL schema file (SQLite), to create the database the panel exports from. */
function sqliteSchema(dir: string): string {
  return fs.readFileSync(path.join(dir, "database", "schema.sql"), "utf-8");
}

/** The parent rows Product's foreign keys need (SQLite enforces them). */
async function insertParents(db: any) {
  await db.insertInto("User").values({ email: "s@example.com", name: "Seller" }).execute();
  await db.insertInto("Category").values({ name: "Home" }).execute();
}

// Drops Review, renames Product's `name` to `title`, and adds Shipment.
function upgradedSchema(orm: Orm): string {
  if (orm === "prisma") {
    return sampleSchema("prisma")
      .replace(/model Review \{[\s\S]*?\n\}\n/, "")
      .replace(/\s*reviews\s+Review\[\]/g, "")
      .replace(/(model Product \{\n[^\n]*\n)\s*name\s+String\n/, "$1  title      String\n")
      .concat("\nmodel Shipment {\n  id      String @id @default(uuid())\n  weight  Float\n}\n");
  }
  return sampleSchema("pure-sql")
    .replace(/CREATE TABLE "Review" \([\s\S]*?\);\n?/, "")
    .replace(/(CREATE TABLE "Product" \(\n[^\n]*\n)\s*"name" TEXT NOT NULL,\n/, '$1  "title" TEXT NOT NULL,\n')
    .concat('\nCREATE TABLE "Shipment" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "weight" REAL NOT NULL\n);\n');
}

async function updateSchema(dir: string, orm: Orm) {
  writeSchema(dir, orm, upgradedSchema(orm));
  // A reviewed dry run, so the field rename's data-loss warning doesn't stop the update.
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  // Raw SQL can't check the database, so it asks whether the migration was applied.
  const run = await runCommand("update-schema", dir, { confirms: orm === "pure-sql" ? [true] : [] });
  expect(run.exitCodes).toEqual([]);
}

describe.each(["rest", "trpc"] as ApiLayer[])("pure SQL + %s panel", (api) => {
  const dir = generatedProject({ orm: "pure-sql", api });

  test("exports from the panel's own schema, then follows an update-schema change", async () => {
    const before = createSqliteKysely(sqliteSchema(dir));
    try {
      await insertParents(before.db);
      await before.db.insertInto("Product").values({ name: "Lamp", price: "12.50", sellerId: 1, categoryId: 1 }).execute();
      const res: Response = await post(exportRoute(dir, { "@/lib/db": { db: before.db } }), "Product", { format: "json" });
      expect(res.status).toBe(200);
      expect(JSON.parse(await bodyText(res))).toEqual([
        // SQLite stores DECIMAL with numeric affinity, so the database itself holds 12.5.
        expect.objectContaining({ id: 1, name: "Lamp", price: "12.5", stock: 0, status: "DRAFT", sellerId: 1, categoryId: 1 }),
      ]);
    } finally {
      before.close();
    }

    await updateSchema(dir, "pure-sql");

    const after = createSqliteKysely(sqliteSchema(dir));
    try {
      await insertParents(after.db);
      await after.db.insertInto("Product").values({ title: "Desk", price: "99", sellerId: 1, categoryId: 1 }).execute();
      await after.db.insertInto("Shipment").values({ weight: 2.5 }).execute();
      const route = exportRoute(dir, { "@/lib/db": { db: after.db } });

      const products: Response = await post(route, "Product", { format: "csv", columns: "all" });
      expect((await bodyText(products)).split("\r\n")[0]).toBe("﻿id,title,price,stock,status,sellerId,categoryId,createdAt");

      const shipments: Response = await post(route, "Shipment", { format: "csv" });
      expect(await bodyText(shipments)).toBe("﻿id,weight\r\n1,2.5\r\n");

      expect(await post(route, "Review", { format: "csv" })).toEqual({
        status: 400,
        body: { error: "Unknown model Review", code: "invalid-request" },
      });
    } finally {
      after.close();
    }
  });
});

describe.each(["rest", "trpc"] as ApiLayer[])("Prisma + %s panel", (api) => {
  const dir = generatedProject({ orm: "prisma", api });

  function recording(rows: Record<string, unknown>[]) {
    const calls: any[] = [];
    return { calls, delegate: { count: async () => rows.length, findMany: async (args: any) => (calls.push(args), rows) } };
  }

  test("exports through the model's delegate, then follows an update-schema change", async () => {
    const product = recording([{ id: "3f2b8c1e-9d4a-4e7b-b6a1-0c5d000000ab", name: "Lamp", sellerId: "aaaaaaaa-0000-4000-8000-0000deadbeef" }]);
    const res: Response = await post(exportRoute(dir, { "@/lib/prisma": { prisma: { product: product.delegate } } }), "Product", { format: "csv" });
    expect(res.status).toBe(200);
    expect((await bodyText(res)).split("\r\n").slice(0, 2)).toEqual([
      "﻿id,name,price,stock,status,sellerId,categoryId,createdAt",
      "000000ab,Lamp,,,,deadbeef,,",
    ]);

    await updateSchema(dir, "prisma");

    const updated = recording([]);
    const shipment = recording([{ id: "3f2b8c1e-9d4a-4e7b-b6a1-0c5d00000001", weight: 2.5 }]);
    const route = exportRoute(dir, { "@/lib/prisma": { prisma: { product: updated.delegate, shipment: shipment.delegate } } });

    await post(route, "Product", { format: "json", columns: "all" });
    expect(Object.keys(updated.calls[0].select)).toEqual(["id", "title", "price", "stock", "status", "sellerId", "categoryId", "createdAt"]);

    const shipments: Response = await post(route, "Shipment", { format: "json", uuidSuffix: false });
    expect(JSON.parse(await bodyText(shipments))).toEqual([{ id: "3f2b8c1e-9d4a-4e7b-b6a1-0c5d00000001", weight: 2.5 }]);
  });
});

test("the panel's proxy refuses an export request without a session", async () => {
  const dir = generatedProject({ orm: "pure-sql", api: "rest" });
  fs.writeFileSync(path.join(dir, "proxy.ts"), writeProxy("Acaraje").toString());
  const proxy = loadGeneratedModule(dir, "proxy.ts", {
    "next/server": { NextResponse: { ...nextServerStub.NextResponse, next: () => ({ status: 200, next: true }) } },
    "@/lib/auth/session-token": { SESSION_COOKIE: "acaraje_session", verifySessionToken: async () => null },
    "@/lib/auth/config": { tryGetAuthSecret: () => "a-secret-of-at-least-16-chars" },
  });

  const res = await proxy.proxy({ nextUrl: { pathname: "/api/export/Product" }, cookies: { get: () => undefined }, url: "http://localhost/api/export/Product" });

  expect(res).toEqual({ status: 401, body: { error: "Unauthorized" } });
  expect(proxy.config.matcher).toContain("/api/:path*");
});

describe("a wide result at the default row limit", () => {
  const COLUMNS = 40;
  const ROWS = 10_000;
  const columnNames = Array.from({ length: COLUMNS }, (_, i) => `c${String(i).padStart(2, "0")}`);
  const sql = `CREATE TABLE "Wide" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n${columnNames.map((c) => `  "${c}" TEXT`).join(",\n")}\n);\n`;
  const dir = generatedProject({ orm: "pure-sql", api: "rest", schema: sql });
  const { db, close } = createSqliteKysely(sql);
  afterAll(close);

  beforeAll(async () => {
    const row = Object.fromEntries(columnNames.map((c) => [c, `${c}-value-with-some-length`]));
    for (let start = 0; start < ROWS; start += 500) {
      await db.insertInto("Wide").values(Array.from({ length: 500 }, () => row)).execute();
    }
  });

  const route = () => exportRoute(dir, { "@/lib/db": { db } });

  test.each(["csv", "json", "xlsx"])("exports all %s rows and every column", async (format) => {
    const res: Response = await post(route(), "Wide", { format, columns: "all" });

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Export-Row-Count")).toBe(String(ROWS));
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (format === "csv") {
      const lines = Buffer.from(bytes).toString("utf-8").trimEnd().split("\r\n");
      expect(lines).toHaveLength(ROWS + 1);
      expect(lines[0].split(",")).toHaveLength(COLUMNS + 1);
    } else if (format === "json") {
      const records = JSON.parse(Buffer.from(bytes).toString("utf-8"));
      expect(records).toHaveLength(ROWS);
      expect(Object.keys(records[ROWS - 1])).toHaveLength(COLUMNS + 1);
    } else {
      const sheet = strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"]);
      expect(sheet).toContain(`<row r="${ROWS + 1}">`);
      expect(sheet).not.toContain(`<row r="${ROWS + 2}">`);
    }
  });

  test("one row past the limit is refused, with no file", async () => {
    await db.insertInto("Wide").values({ c00: "one too many" }).execute();
    const res = await post(route(), "Wide", { format: "xlsx" });

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: "row-limit", details: { matching: ROWS + 1, limit: ROWS } });
  });
});
