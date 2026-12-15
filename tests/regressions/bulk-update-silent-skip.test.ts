/**
 * Regression (PR #37 audit, finding 1): a Bulk Update batch could save only some records and report
 * that all were updated. A trigger can silently skip a row's update (SQLite's RAISE(IGNORE), a
 * PostgreSQL BEFORE trigger returning NULL): the statement succeeds but changes nothing. The Kysely
 * adapter counted every write that didn't throw as done, so the batch committed the other records
 * and reported the skipped one as updated.
 *
 * Every write must update its row: a skipped one rolls the whole batch back and pauses it on that
 * record. The control: a trigger that rewrites the stored value still counts as written.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { sqlParser } from "../../src/steps/sql-parser";
import { fakePrisma } from "../helpers/fake-prisma";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

jest.setTimeout(120000);

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-bulk-skip-${label}-`));
  dirs.push(dir);
  return dir;
}

function parse(name: string, text: string) {
  const file = path.join(tmpDir("schema"), name);
  fs.writeFileSync(file, text);
  return name.endsWith(".sql") ? sqlParser(file, "Sqlite") : prismaParser(file);
}

const json = (body: unknown) => ({ json: async () => body }) as any;

async function attempt(patch: (body: unknown) => Promise<{ body: any }>, request: Record<string, unknown>) {
  const review = (await patch({ intent: "preview", ...request })).body.review;
  const reviewed = { ids: review.ids, current: Object.fromEntries(review.rows.map((row: any) => [row.id, row.current])) };
  return (await patch({ intent: "commit", ...request, reviewed })).body;
}

const SKIPPED = {
  reason: "skipped",
  message: "The database didn't apply this record's update, though it still held the reviewed values (a trigger may have skipped it)",
};

describe("pure SQL on SQLite", () => {
  const TABLE = `CREATE TABLE "Employee" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "nickname" TEXT
);`;
  const TRIGGERS = `
CREATE TRIGGER "skip_frozen" BEFORE UPDATE ON "Employee" WHEN NEW."name" = 'frozen' BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER "upper_nickname" AFTER UPDATE OF "nickname" ON "Employee"
BEGIN UPDATE "Employee" SET "nickname" = upper(NEW."nickname") WHERE "id" = NEW."id"; END;`;
  const schema = parse("schema.sql", TABLE);
  const dir = tmpDir("sql");
  generateCRUD(schema, "pure-sql", "rest", dir);

  let db: any;
  let close: () => void;
  let patch: (body: unknown) => Promise<{ body: any }>;
  const names = async () => (await db.selectFrom("Employee").select(["name", "nickname"]).orderBy("id").execute()) as { name: string; nickname: string | null }[];

  beforeEach(async () => {
    ({ db, close } = createSqliteKysely(TABLE + TRIGGERS));
    await db.insertInto("Employee").values([{ name: "Ana" }, { name: "Bo" }]).execute();
    patch = loadGeneratedModule(dir, "app/api/crud/Employee/route.ts", { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } }).PATCH;
  });
  afterEach(() => close());

  test("a row a trigger silently skips rolls the batch back and pauses on that record", async () => {
    const result = await attempt((body) => patch(json(body)), {
      target: { mode: "selected", ids: ["1", "2"] },
      changes: [{ field: "name", action: "set", value: "Renamed" }],
      overrides: { "2": [{ field: "name", action: "set", value: "frozen" }] },
    });
    expect(result).toEqual({ status: "conflict", conflicts: [{ id: "2", ...SKIPPED }] });
    expect((await names()).map((row) => row.name)).toEqual(["Ana", "Bo"]);
  });

  test("a row whose stored value a trigger rewrites still counts as written", async () => {
    const result = await attempt((body) => patch(json(body)), { target: { mode: "selected", ids: ["1", "2"] }, changes: [{ field: "nickname", action: "set", value: "team" }] });
    expect(result).toMatchObject({ status: "updated", updated: ["1", "2"], counts: { updated: 2, match: 0 } });
    expect((await names()).map((row) => row.nickname)).toEqual(["TEAM", "TEAM"]);
  });
});

describe("Prisma", () => {
  const schema = parse(
    "schema.prisma",
    `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Employee {
  id   Int    @id @default(autoincrement())
  name String
}
`,
  );
  const dir = tmpDir("prisma");
  generateCRUD(schema, "prisma", "rest", dir);

  test("an update that counts no row while the record still holds the reviewed values is reported as skipped", async () => {
    const fake = fakePrisma({ employee: [1, 2].map((id) => ({ id, name: `Employee ${id}` })) }, { withLedger: false });
    fake.hooks.beforeUpdate = (_model, _where, data) => (data.name === "frozen" ? "skip" : undefined);
    const { PATCH } = loadGeneratedModule(dir, "app/api/crud/Employee/route.ts", {
      "next/server": nextServerStub,
      "@/lib/prisma": { prisma: fake.prisma },
      "@prisma/client": { Prisma: {} },
      "@/lib/parsed-schema": { parsedSchema: schema },
    });
    const result = await attempt((body) => PATCH(json(body)), {
      target: { mode: "selected", ids: ["1", "2"] },
      changes: [{ field: "name", action: "set", value: "Renamed" }],
      overrides: { "2": [{ field: "name", action: "set", value: "frozen" }] },
    });
    expect(result).toEqual({ status: "conflict", conflicts: [{ id: "2", ...SKIPPED }] });
    expect(fake.tables().employee.map((row) => row.name)).toEqual(["Employee 1", "Employee 2"]);
  });
});
