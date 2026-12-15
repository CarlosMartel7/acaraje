/**
 * Data Import's transaction contract (lib/import/ledger.ts): a confirmed import's records and its
 * outcome commit together, exactly once per request id, and a retry returns the original outcome.
 * The pure-SQL ledger runs against a real in-memory SQLite database; the Prisma ledger against an
 * in-memory Prisma Client whose interactive transactions commit or discard their writes as one.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { IMPORT_LEDGER_TABLE } from "../src/shared/import-ledger";
import { loadGeneratedModule } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

const SAMPLE_DBS = path.join(__dirname, "sampleDBs");
const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function generate(schema: PrismaSchema.ParsedSchema, orm: "prisma" | "pure-sql"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-ledger-"));
  tmpDirs.push(dir);
  generateCRUD(schema, orm, "rest", dir);
  return dir;
}

const outcome = (created: number) => ({ created, skipped: [] as number[] });

describe("pure-SQL ledger (SQLite)", () => {
  const schemaSql = fs.readFileSync(path.join(SAMPLE_DBS, "schema.sqlite.sql"), "utf-8");
  const appDir = generate(sqlParser(path.join(SAMPLE_DBS, "schema.sqlite.sql"), "Sqlite"), "pure-sql");

  function setup() {
    const { db, close } = createSqliteKysely(schemaSql);
    const ledger = loadGeneratedModule(appDir, "lib/import/ledger.ts", { "@/lib/db": { db } });
    const categories = async () => (await db.selectFrom("Category").select("name").orderBy("name").execute()).map((r: any) => r.name);
    const ledgerRows = async () => db.selectFrom(IMPORT_LEDGER_TABLE).selectAll().execute();
    return { db, close, ledger, categories, ledgerRows };
  }

  function insertCategories(names: string[]) {
    return async (trx: any) => {
      for (const name of names) await trx.insertInto("Category").values({ name }).execute();
      return outcome(names.length);
    };
  }

  test("creates the ledger table on first use and commits the records with their outcome", async () => {
    const { close, ledger, categories, ledgerRows } = setup();

    const result = await ledger.runImportBatch("request-0001", "Category", insertCategories(["Books", "Games"]));

    expect(result).toEqual({ replayed: false, outcome: outcome(2) });
    expect(await categories()).toEqual(["Books", "Games"]);
    const rows = await ledgerRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "request-0001", model: "Category", outcome: JSON.stringify(outcome(2)) });
    close();
  });

  test("a retry of a committed request returns the original outcome without writing again", async () => {
    const { close, ledger, categories } = setup();
    await ledger.runImportBatch("request-0002", "Category", insertCategories(["Books"]));

    const work = jest.fn(insertCategories(["Books again"]));
    const retry = await ledger.runImportBatch("request-0002", "Category", work);

    expect(retry).toEqual({ replayed: true, outcome: outcome(1) });
    expect(work).not.toHaveBeenCalled();
    expect(await categories()).toEqual(["Books"]);
    expect(await ledger.findImportBatch("request-0002")).toEqual({ model: "Category", outcome: outcome(1) });
    close();
  });

  test("a failure after an earlier row was written rolls back the whole batch and its ledger row", async () => {
    const { close, ledger, categories, ledgerRows } = setup();
    // Category.name is unique: the second insert fails after the first succeeded.
    const failing = insertCategories(["Books", "Books"]);

    await expect(ledger.runImportBatch("request-0003", "Category", failing)).rejects.toThrow(/UNIQUE/);

    expect(await categories()).toEqual([]);
    expect(await ledgerRows()).toEqual([]);
    // Nothing committed, so the same request can run again.
    const retry = await ledger.runImportBatch("request-0003", "Category", insertCategories(["Books"]));
    expect(retry.replayed).toBe(false);
    expect(await categories()).toEqual(["Books"]);
    close();
  });

  test("concurrent confirmations of the same request create the batch once", async () => {
    const { close, ledger, categories } = setup();
    const work = jest.fn(insertCategories(["Books", "Games"]));

    const results = await Promise.all([
      ledger.runImportBatch("request-0004", "Category", work),
      ledger.runImportBatch("request-0004", "Category", work),
    ]);

    expect(work).toHaveBeenCalledTimes(1);
    expect(results.map((r: any) => r.replayed).sort()).toEqual([false, true]);
    expect(results.every((r: any) => r.outcome.created === 2)).toBe(true);
    expect(await categories()).toEqual(["Books", "Games"]);
    close();
  });

  test("a request id is never reused for another table", async () => {
    const { close, ledger } = setup();
    await ledger.runImportBatch("request-0005", "Category", insertCategories(["Books"]));

    await expect(ledger.runImportBatch("request-0005", "User", jest.fn())).rejects.toThrow(
      new ledger.ImportRequestConflictError("request-0005", "Category"),
    );
    close();
  });

  test("request ids are checked before they reach the database", () => {
    const { close, ledger } = setup();
    expect(ledger.isImportRequestId("3f1c2a9e-0b7d-4c55-9a51-0d8f6c1e2b3a")).toBe(true);
    for (const bad of ["", "short", "x".repeat(65), "drop table;", 42, null]) {
      expect(ledger.isImportRequestId(bad)).toBe(false);
    }
    close();
  });
});

/**
 * An in-memory Prisma Client with just what the ledger and a batch use: a ledger delegate, a
 * category delegate, and interactive transactions that apply their writes only if the callback
 * resolves. `beforeTransaction` lets a test commit a competing request at the right moment.
 */
type Tables = { ledger: Map<string, any>; categories: string[] };

function fakePrisma(options: { withLedger?: boolean; beforeTransaction?: (committed: Tables) => void } = {}) {
  const committed: Tables = { ledger: new Map(), categories: [] };

  const uniqueError = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
  const client = (tables: Tables): any => ({
    ...(options.withLedger === false
      ? {}
      : {
          acarajeImportBatch: {
            findUnique: async ({ where, select }: any) => {
              const row = tables.ledger.get(where.id);
              return row ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : null;
            },
            create: async ({ data }: any) => {
              if (tables.ledger.has(data.id)) throw uniqueError();
              tables.ledger.set(data.id, { ...data });
            },
            update: async ({ where, data }: any) => {
              tables.ledger.set(where.id, { ...tables.ledger.get(where.id), ...data });
            },
          },
        }),
    category: {
      create: async ({ data }: any) => {
        if (tables.categories.includes(data.name)) throw uniqueError();
        tables.categories.push(data.name);
      },
    },
  });

  const prisma = {
    ...client(committed),
    $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>, txOptions: unknown) => {
      options.beforeTransaction?.(committed);
      const staged: Tables = { ledger: new Map(committed.ledger), categories: [...committed.categories] };
      const result = await fn(client(staged));
      committed.ledger = staged.ledger;
      committed.categories = staged.categories;
      return result;
    }),
  };
  return { prisma, committed };
}

describe("Prisma ledger", () => {
  const appDir = generate(prismaParser(path.join(SAMPLE_DBS, "schema.prisma")), "prisma");
  const load = (prisma: unknown) => loadGeneratedModule(appDir, "lib/import/ledger.ts", { "@/lib/prisma": { prisma } });

  const insertCategories = (names: string[]) => async (tx: any) => {
    for (const name of names) await tx.category.create({ data: { name } });
    return outcome(names.length);
  };

  test("asks for the ledger model until Prisma Client has it", async () => {
    const ledger = load(fakePrisma({ withLedger: false }).prisma);

    expect(ledger.importLedgerReady()).toBe(false);
    const run = ledger.runImportBatch("request-0001", "Category", jest.fn());
    await expect(run).rejects.toBeInstanceOf(ledger.ImportLedgerMissingError);
    await expect(run).rejects.toMatchObject({ setup: expect.stringContaining("model AcarajeImportBatch {") });
  });

  test("commits the records and the outcome in one interactive transaction, then replays it", async () => {
    const { prisma, committed } = fakePrisma();
    const ledger = load(prisma);
    expect(ledger.importLedgerReady()).toBe(true);

    const first = await ledger.runImportBatch("request-0002", "Category", insertCategories(["Books", "Games"]));
    const work = jest.fn();
    const retry = await ledger.runImportBatch("request-0002", "Category", work);

    expect(first).toEqual({ replayed: false, outcome: outcome(2) });
    expect(retry).toEqual({ replayed: true, outcome: outcome(2) });
    expect(work).not.toHaveBeenCalled();
    expect(committed.categories).toEqual(["Books", "Games"]);
    expect(committed.ledger.get("request-0002")).toMatchObject({ model: "Category", outcome: JSON.stringify(outcome(2)) });
    // Prisma's 5-second default would cut a large import short.
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({ timeout: 300000 });
  });

  test("a failing row rolls back the batch and the ledger row", async () => {
    const { prisma, committed } = fakePrisma();
    const ledger = load(prisma);

    await expect(ledger.runImportBatch("request-0003", "Category", insertCategories(["Books", "Books"]))).rejects.toThrow(
      /Unique constraint/,
    );

    expect(committed.categories).toEqual([]);
    expect(committed.ledger.size).toBe(0);
  });

  test("a confirmation that loses the race to a concurrent one returns the winner's outcome", async () => {
    // The competing confirmation commits after this one checked the ledger but before its
    // transaction claims the request id, so the claim fails on the ledger's primary key.
    const { prisma, committed } = fakePrisma({
      beforeTransaction: (tables) => {
        tables.ledger.set("request-0004", { id: "request-0004", model: "Category", outcome: JSON.stringify(outcome(5)) });
      },
    });
    const ledger = load(prisma);
    const work = jest.fn(insertCategories(["Books"]));

    const result = await ledger.runImportBatch("request-0004", "Category", work);

    expect(result).toEqual({ replayed: true, outcome: outcome(5) });
    expect(work).not.toHaveBeenCalled();
    expect(committed.categories).toEqual([]);
  });
});
