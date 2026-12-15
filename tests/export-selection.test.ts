/**
 * Selecting an export's rows and columns (lib/export/request.ts with prisma-rows.ts or
 * kysely-rows.ts): the same filtered, sorted rows the list endpoints page through, only authorized
 * columns, and a configurable row limit enforced before anything is generated. The modules are
 * loaded from freshly generated apps and run against a real in-memory SQLite database (pure SQL)
 * or a recording Prisma delegate.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { loadGeneratedModule } from "./helpers/generated-module";
import { prismaClientStub, recordingDelegate } from "./helpers/prisma-export-stub";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-export-selection-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

/** Writes 'source' as a schema file, parses it, generates CRUD for it and returns a module loader. */
function generatedApp(orm: "prisma" | "pure-sql", source: string) {
  const schemaFile = path.join(tmpDir("schema"), orm === "prisma" ? "schema.prisma" : "schema.sql");
  fs.writeFileSync(schemaFile, source);
  const schema = orm === "prisma" ? prismaParser(schemaFile) : sqlParser(schemaFile, "Sqlite");
  const dir = tmpDir(orm);
  generateCRUD(schema, orm, "rest", dir);
  const load = (file: string) => loadGeneratedModule(dir, file, { "@/lib/parsed-schema": { parsedSchema: schema } });
  return {
    request: load("lib/export/request.ts"),
    rows: load(orm === "prisma" ? "lib/export/prisma-rows.ts" : "lib/export/kysely-rows.ts"),
    exportSchema: load("lib/export/export-schema.ts").exportSchema,
    filterSchema: load("lib/crud/filter-schema.ts").filterSchema,
  };
}

// Ten columns plus a restricted one: the first eight are visible, two are hidden but authorized.
const SQL_SCHEMA = `
CREATE TABLE "Member" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "team" TEXT NOT NULL,
  "score" INTEGER NOT NULL,
  "c4" TEXT,
  "c5" TEXT,
  "c6" TEXT,
  "c7" TEXT,
  "hidden1" TEXT,
  "hidden2" TEXT
);
`;

const VISIBLE = ["id", "name", "team", "score", "c4", "c5", "c6", "c7"];

describe("pure SQL (Kysely on SQLite)", () => {
  const app = generatedApp("pure-sql", SQL_SCHEMA);
  const { db, close } = createSqliteKysely(SQL_SCHEMA);
  afterAll(close);

  beforeAll(async () => {
    // 45 members, more than two list pages, scored so the sort differs from insertion order.
    const values = Array.from({ length: 45 }, (_, i) => ({
      name: `member-${String(i).padStart(2, "0")}`,
      passwordHash: `secret-${i}`,
      team: i % 3 === 0 ? "red" : "blue",
      score: (i * 7) % 45,
      hidden1: `h1-${i}`,
      hidden2: `h2-${i}`,
    }));
    await db.insertInto("Member").values(values).execute();
  });

  const target = () => ({ db, dialect: "sqlite", fieldKinds: app.filterSchema.models.Member.fieldKinds });

  function resolve(body: Record<string, unknown>) {
    const resolution = app.request.resolveExportRequest(body, app.filterSchema, app.exportSchema, "Member");
    if (!resolution.ok) throw new Error(resolution.error);
    return resolution.value;
  }

  test("selects every filtered row across pages, in the requested order, with the visible columns", async () => {
    const request = resolve({
      format: "csv",
      filters: { type: "group", combinator: "and", children: [{ field: "team", operator: "equals", value: "blue" }] },
      sortField: "score",
      sortOrder: "asc",
    });

    const selection = await app.rows.selectKyselyExportRows(target(), request, { limit: 10_000, maxBytes: Infinity });

    expect(selection.columns.map((c: any) => c.key)).toEqual(VISIBLE);
    expect(selection.rows).toHaveLength(30);
    expect(selection.rows.every((r: any) => r.team === "blue")).toBe(true);
    const scores = selection.rows.map((r: any) => r.score);
    expect(scores).toEqual([...scores].sort((a, b) => a - b));
    // Only the requested columns are read.
    expect(Object.keys(selection.rows[0])).toEqual(VISIBLE);
  });

  test("applies the list's free-text search", async () => {
    const request = resolve({ format: "json", search: "member-1" });
    const selection = await app.rows.selectKyselyExportRows(target(), request, { limit: 10_000, maxBytes: Infinity });

    expect(selection.rows.map((r: any) => r.name).sort()).toEqual(
      ["member-10", "member-11", "member-12", "member-13", "member-14", "member-15", "member-16", "member-17", "member-18", "member-19"],
    );
  });

  test("search never matches restricted fields", async () => {
    const request = resolve({ format: "json", search: "secret-1" });
    expect(await app.rows.countKyselyExportRows(target(), request)).toBe(0);
  });

  test("'all' adds the hidden authorized columns but never the restricted ones", async () => {
    const request = resolve({ format: "csv", columns: "all" });
    const selection = await app.rows.selectKyselyExportRows(target(), request, { limit: 10_000, maxBytes: Infinity });

    expect(selection.columns.map((c: any) => c.key)).toEqual([...VISIBLE, "hidden1", "hidden2"]);
    expect(selection.rows).toHaveLength(45);
    expect(selection.rows.some((r: any) => "passwordHash" in r)).toBe(false);
  });

  test("follows the table's shown columns and their order, hidden authorized ones included", async () => {
    // As after applying a preset and then changing columns: a hidden column shown, the order changed.
    const request = resolve({ format: "csv", columnKeys: ["score", "hidden2", "name"], sortField: "score", sortOrder: "desc" });
    const selection = await app.rows.selectKyselyExportRows(target(), request, { limit: 10_000, maxBytes: Infinity });

    expect(selection.columns.map((c: any) => c.key)).toEqual(["score", "hidden2", "name"]);
    expect(Object.keys(selection.rows[0])).toEqual(["score", "hidden2", "name"]);
    // Every matching row, whatever page size the table shows.
    expect(selection.rows).toHaveLength(45);
  });

  test("an empty result is a valid, empty selection", async () => {
    const request = resolve({
      format: "xlsx",
      filters: { type: "group", combinator: "and", children: [{ field: "team", operator: "equals", value: "green" }] },
    });

    expect(await app.rows.countKyselyExportRows(target(), request)).toBe(0);
    expect(await app.rows.selectKyselyExportRows(target(), request, { limit: 10_000, maxBytes: Infinity })).toEqual({
      columns: request.columns,
      rows: [],
    });
  });

  test("refuses a result over the limit instead of truncating it", async () => {
    const request = resolve({ format: "csv" });

    await expect(app.rows.selectKyselyExportRows(target(), request, { limit: 44, maxBytes: Infinity })).rejects.toMatchObject({
      name: "ExportError",
      code: "row-limit",
      details: { matching: 45, limit: 44 },
      message: expect.stringContaining("at most 44"),
    });
    // Exactly at the limit is fine.
    expect((await app.rows.selectKyselyExportRows(target(), request, { limit: 45, maxBytes: Infinity })).rows).toHaveLength(45);
  });
});

describe("Prisma", () => {
  const app = generatedApp(
    "prisma",
    `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Member {
  id           String   @id @default(uuid())
  name         String
  passwordHash String
  createdAt    DateTime @default(now())
}
`,
  );

  const OPTIONS = { maxBytes: Infinity, caseInsensitive: true, isolationLevel: "RepeatableRead" };

  /** A client whose Member delegate reports 'count' and pages through 'rows'. */
  function client(count: number, rows: Record<string, unknown>[] = []) {
    const member = recordingDelegate(rows, count);
    return { member, ...prismaClientStub({ member }) };
  }

  function resolve(body: Record<string, unknown>) {
    const resolution = app.request.resolveExportRequest(body, app.filterSchema, app.exportSchema, "member");
    if (!resolution.ok) throw new Error(resolution.error);
    return resolution.value;
  }

  test("counts and reads in one snapshot transaction: the list's where, a total order, only the requested columns", async () => {
    const { member, client: prisma, transactions } = client(2, [{ id: "a" }, { id: "b" }]);
    const request = resolve({
      format: "csv",
      columns: "all",
      filters: [{ field: "name", operator: "contains", value: "ann" }],
      sortField: "name",
      sortOrder: "asc",
    });

    const selection = await app.rows.selectPrismaExportRows(prisma, request, { limit: 100, ...OPTIONS });

    const where = { AND: [{ name: { contains: "ann", mode: "insensitive" } }] };
    expect(transactions).toEqual([{ isolationLevel: "RepeatableRead", timeout: 120_000 }]);
    expect(member.calls.count).toEqual([{ where }]);
    // passwordHash is never selected, even for "all". The first batch is one row, the next sized from the budget.
    const read = { where, orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, name: true, createdAt: true } };
    expect(member.calls.findMany).toEqual([
      { ...read, skip: 0, take: 1 },
      { ...read, skip: 1, take: 4 },
    ]);
    expect(selection.rows).toEqual([{ id: "a" }, { id: "b" }]);
  });

  test("refuses an over-limit count without reading any row", async () => {
    const { member, client: prisma } = client(11);
    const request = resolve({ format: "json" });

    await expect(app.rows.selectPrismaExportRows(prisma, request, { limit: 10, ...OPTIONS })).rejects.toMatchObject({
      code: "row-limit",
      details: { matching: 11, limit: 10 },
    });
    expect(member.calls.findMany).toHaveLength(0);
  });

  test("refuses rows past the limit even when the count was under it, reading only one past it", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ id: String(i) }));
    const { member, client: prisma } = client(10, rows);
    const request = resolve({ format: "json" });

    await expect(app.rows.selectPrismaExportRows(prisma, request, { limit: 10, ...OPTIONS })).rejects.toMatchObject({
      code: "row-limit",
    });
    expect(member.fetched()).toBe(11);
  });
});

describe("request validation", () => {
  const app = generatedApp("pure-sql", SQL_SCHEMA);
  const resolve = (body: unknown, model = "Member") =>
    app.request.resolveExportRequest(body, app.filterSchema, app.exportSchema, model);

  test("defaults to visible columns, UUID suffixes and the list's default order", () => {
    const resolution = resolve({ format: "csv" });

    expect(resolution.ok).toBe(true);
    expect(resolution.value).toMatchObject({
      model: "Member",
      format: "csv",
      uuidSuffix: true,
      preview: false,
      search: "",
      filter: null,
      orderBy: [{ field: "id", order: "desc" }],
    });
    expect(resolution.value.columns.map((c: any) => c.key)).toEqual(VISIBLE);
  });

  test.each([
    [{}, /format/],
    [{ format: "pdf" }, /format/],
    [{ format: "csv", columns: "hidden" }, /columns/],
    [{ format: "csv", uuidSuffix: "yes" }, /uuidSuffix/],
    [{ format: "csv", search: 3 }, /search/],
    [{ format: "csv", sortOrder: "up" }, /sortOrder/],
    [{ format: "csv", sortField: "passwordHash" }, /passwordHash/],
    [{ format: "csv", filters: [{ field: "passwordHash", operator: "equals", value: "x" }] }, /passwordHash/],
    [
      {
        format: "csv",
        filters: { type: "group", combinator: "or", children: [{ type: "group", combinator: "and", children: [{ field: "passwordHash", operator: "startsWith", value: "a" }] }] },
      },
      /passwordHash/,
    ],
    [[], /JSON object/],
    [null, /JSON object/],
  ])("rejects %j", (body, message) => {
    const resolution = resolve(body);
    expect(resolution.ok).toBe(false);
    expect(resolution.error).toMatch(message);
  });

  test("the table's shown columns replace the default visible ones; all fields keep their own", () => {
    expect(resolve({ format: "csv", columnKeys: ["hidden1", "id"] }).value.columns.map((c: any) => c.key)).toEqual(["hidden1", "id"]);
    expect(resolve({ format: "csv", columns: "visible", columnKeys: ["name"] }).value.columns.map((c: any) => c.key)).toEqual(["name"]);
    expect(resolve({ format: "csv", columns: "all" }).value.columns.map((c: any) => c.key)).toEqual([...VISIBLE, "hidden1", "hidden2"]);
  });

  test.each([
    [["passwordHash"], /"passwordHash" is not a column Member can export/],
    [["name", "nope"], /"nope" is not a column Member can export/],
    [["name", "name"], /"name" is listed twice/],
    [[], /non-empty list/],
    ["name", /non-empty list/],
    [["name", 3], /non-empty list/],
  ])("refuses shown columns %j", (columnKeys, message) => {
    const resolution = resolve({ format: "csv", columnKeys });
    expect(resolution.ok).toBe(false);
    expect(resolution.error).toMatch(message);
  });

  test("refuses shown columns with all fields, which has its own", () => {
    expect(resolve({ format: "csv", columns: "all", columnKeys: ["name"] })).toEqual({
      ok: false,
      error: 'Invalid "columnKeys": it only applies to the visible columns',
    });
  });

  test("rejects an unknown model", () => {
    expect(resolve({ format: "csv" }, "Nope")).toEqual({ ok: false, error: "Unknown model Nope" });
  });

  test("reads the row limit from ACARAJE_EXPORT_MAX_ROWS, defaulting to 10,000", () => {
    expect(app.request.readExportRowLimit(undefined)).toBe(10_000);
    expect(app.request.readExportRowLimit("")).toBe(10_000);
    expect(app.request.readExportRowLimit("250")).toBe(250);
    for (const bad of ["0", "-5", "1.5", "lots", "1e400"]) {
      expect(() => app.request.readExportRowLimit(bad)).toThrow(/ACARAJE_EXPORT_MAX_ROWS/);
    }
  });
});
