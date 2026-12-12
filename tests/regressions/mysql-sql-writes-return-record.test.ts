/**
 * Regression (found by the Audit Logs end-to-end matrix on real databases): pure-SQL panels
 * created and updated records with `.returningAll()`, and MySQL has no RETURNING clause, so on
 * MySQL every create and update failed with a syntax error ("near 'returning *'"). The generated
 * code left the MySQL variant for the developer to write. Writes now go through
 * lib/crud/kysely-writes.ts, which on MySQL writes and then reads the record back by its key.
 *
 * The client here compiles MySQL's SQL (Kysely's MySQL compiler) and runs it on SQLite storage
 * through a driver that, like MySQL, refuses RETURNING.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { Kysely, MysqlAdapter, MysqlIntrospector, MysqlQueryCompiler, SqliteDialect } from "kysely";

import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { ApiLayer } from "../../src/shared/api-layer";
import { loadGeneratedModule, nextServerStub, trpcInitStub, TRPCErrorStub } from "../helpers/generated-module";
import { cleanupProjects, generatedProject } from "../helpers/generated-project";
import { typeCheckPanel } from "../helpers/type-check";

const SCHEMA = "CREATE TABLE `Product` (\n  `id` INT AUTO_INCREMENT PRIMARY KEY,\n  `name` VARCHAR(255) NOT NULL,\n  `status` VARCHAR(32)\n) ENGINE=InnoDB;\n";
const STORAGE = 'CREATE TABLE `Product` (`id` INTEGER PRIMARY KEY AUTOINCREMENT, `name` TEXT NOT NULL, `status` TEXT);';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-mysql-writes-"));
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  cleanupProjects();
});
fs.writeFileSync(path.join(dir, "schema.sql"), SCHEMA);
const schema = sqlParser(path.join(dir, "schema.sql"), "Mysql");
generateCRUD(schema, "pure-sql", "rest", path.join(dir, "rest"));
generateCRUD(schema, "pure-sql", "trpc", path.join(dir, "trpc"));

function mysqlLikeKysely(): Kysely<any> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(STORAGE);
  const database = {
    prepare(statement: string) {
      if (/\breturning\b/i.test(statement)) {
        throw new Error("You have an error in your SQL syntax; check the manual that corresponds to your MySQL server version for the right syntax to use near 'returning *'");
      }
      const prepared = sqlite.prepare(statement);
      return {
        reader: prepared.columns().length > 0,
        all: (params: readonly unknown[]) => prepared.all(...params),
        run: (params: readonly unknown[]) => prepared.run(...params),
        iterate: (params: readonly unknown[]) => prepared.iterate(...params),
      };
    },
    close: () => sqlite.close(),
  };
  const storage = new SqliteDialect({ database: database as any });
  return new Kysely<any>({
    dialect: {
      createAdapter: () => new MysqlAdapter(),
      createDriver: () => storage.createDriver(),
      createQueryCompiler: () => new MysqlQueryCompiler(),
      createIntrospector: (db) => new MysqlIntrospector(db),
    },
  });
}

// The audit context is tested on its own (tests/audit-context.test.ts); here it is a plain transaction.
const auditContextStub = {
  AuditEventTooLargeError: class extends Error {},
  withAuditContext: (db: Kysely<any>, _context: unknown, work: (trx: Kysely<any>) => Promise<unknown>) => db.transaction().execute(work),
  withAuditEvents: async (db: Kysely<any>, _context: unknown, work: (trx: Kysely<any>) => Promise<unknown>) => ({ result: await db.transaction().execute(work), events: [] }),
};

function panel(api: ApiLayer) {
  const db = mysqlLikeKysely();
  const base = path.join(dir, api);
  const stubs = {
    "@/lib/db": { db },
    "@/lib/parsed-schema": { parsedSchema: schema },
    "next/server": nextServerStub,
    "@/lib/audit/context": auditContextStub,
    "@/server/trpc/init": trpcInitStub,
    "@trpc/server": { TRPCError: TRPCErrorStub },
  };
  if (api === "trpc") {
    const { handlers } = loadGeneratedModule(base, "server/trpc/routers/crud/models/Product.ts", stubs);
    return { create: (data: object) => handlers.create(data), update: (id: string, data: object) => handlers.update(id, data) };
  }
  const json = (body: unknown) => ({ json: async () => body, headers: new Headers() });
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const answer = async (res: Promise<{ status: number; body: any }>) => {
    const { status, body } = await res;
    if (status >= 300) throw new Error(`${status}: ${body?.error}`);
    return body;
  };
  return {
    create: (data: object) => answer(loadGeneratedModule(base, "app/api/crud/Product/route.ts", stubs).POST(json(data))),
    update: (id: string, data: object) => answer(loadGeneratedModule(base, "app/api/crud/Product/[id]/route.ts", stubs).PUT(json(data), params(id))),
  };
}

describe.each(["rest", "trpc"] as ApiLayer[])("a MySQL pure-SQL panel (%s)", (api) => {
  test("creating a record answers with the stored record, its new key included", async () => {
    const p = panel(api);

    expect(await p.create({ name: "Lamp", status: "DRAFT" })).toMatchObject({ id: 1, name: "Lamp", status: "DRAFT" });
    expect(await p.create({ name: "Desk" })).toMatchObject({ id: 2, name: "Desk", status: null });
  });

  test("updating a record answers with the stored record", async () => {
    const p = panel(api);
    await p.create({ name: "Lamp", status: "DRAFT" });

    expect(await p.update("1", { status: "SOLD" })).toMatchObject({ id: 1, name: "Lamp", status: "SOLD" });
    // A change that leaves the values as they were still answers with the record.
    expect(await p.update("1", { status: "SOLD" })).toMatchObject({ id: 1, status: "SOLD" });
  });

  test("updating a record that doesn't exist fails", async () => {
    await expect(panel(api).update("99", { status: "SOLD" })).rejects.toThrow();
  });
});

test("a MySQL pure-SQL panel's writes type-check", () => {
  expect(typeCheckPanel(generatedProject({ orm: "pure-sql", api: "rest", schema: SCHEMA, provider: "mysql" }))).toBe("");
});
