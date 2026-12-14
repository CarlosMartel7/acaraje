/**
 * Record Restoration's inverse writes (lib/crud/reversals.ts and its Kysely and Prisma adapters),
 * run as the generator writes them. Pure-SQL panels run against a real in-memory SQLite database
 * with the AuditLogs table and Audit Logs' capture triggers installed, so every reversal's audit
 * event is the one the triggers and the panel's audit context really record. Prisma panels run
 * against the transactional in-memory stand-in in tests/helpers/fake-prisma.ts.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { auditLogSql } from "../src/shared/audit-log";
import { auditTableFromModel, auditTriggerSql } from "./helpers/audit-triggers";
import { sampleSchema } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";
import { fakePrisma } from "./helpers/fake-prisma";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-reversals-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

function parse(text: string, file: string): PrismaSchema.ParsedSchema {
  const target = path.join(tmpDir("schema"), file);
  fs.writeFileSync(target, text);
  return file.endsWith(".prisma") ? prismaParser(target) : sqlParser(target, "Sqlite");
}

// The sample schema, plus a table with a credential column the panel never keeps.
const SQL_SCHEMA =
  sampleSchema("pure-sql") +
  `
CREATE TABLE "Account" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "login" TEXT NOT NULL,
  "passwordHash" TEXT
);
`;

const ACTOR = "ana (u-1)";

describe("pure SQL on SQLite", () => {
  const schema = parse(SQL_SCHEMA, "schema.sql");
  const dir = tmpDir("sql");
  generateCRUD(schema, "pure-sql", "rest", dir);
  const stubs = { "@/lib/parsed-schema": { parsedSchema: schema } };
  const modelNames = schema.models.map((model) => model.name);

  let db: any;
  let close: () => void;
  let reverse: (request: Record<string, unknown>) => Promise<any>;
  let version: (row: Record<string, unknown>) => string;

  beforeEach(async () => {
    ({ db, close } = createSqliteKysely(SQL_SCHEMA));
    for (const statement of [auditLogSql("sqlite"), ...captureTriggers()]) await rawExec(statement);
    const { reverseKyselyChange } = loadGeneratedModule(dir, "lib/crud/kysely-reversals.ts", stubs);
    reverse = (request) => reverseKyselyChange(db, { actor: ACTOR, ...request }, "sqlite");
    version = loadGeneratedModule(dir, "lib/crud/duplication.ts").recordVersion;

    await db.insertInto("User").values({ email: "ana@x.io", name: "Ana" }).execute();
    await db.insertInto("User").values({ email: "bo@x.io", name: "Bo" }).execute();
    await db.insertInto("Category").values({ name: "Lighting" }).execute();
    await db.insertInto("Category").values({ name: "Empty" }).execute();
    await db.insertInto("Product").values({ name: "Lamp", price: "19.90", stock: 4, status: "PUBLISHED", sellerId: 1, categoryId: 1 }).execute();
    await db.insertInto("Account").values({ login: "ana", passwordHash: "x$secret" }).execute();
  });
  afterEach(() => close());

  // Detailed capture of every operation and column of every table, as the Trigger Manager installs it.
  function captureTriggers(): string[] {
    return schema.models.flatMap((model) => {
      const table = auditTableFromModel(model, modelNames);
      const capture = { operations: ["INSERT", "UPDATE", "DELETE"] as const, fields: table.columns.map((column) => column.name), mode: "Detailed" as const, summaryKeys: false };
      return auditTriggerSql("sqlite", table, { ...capture, operations: [...capture.operations] }).create;
    });
  }

  async function rawExec(statement: string): Promise<void> {
    const { sql } = await import("kysely");
    await sql.raw(statement).execute(db);
  }

  const row = (table: string, id: number) => db.selectFrom(table).selectAll().where("id", "=", id).executeTakeFirst();
  const panelEvents = async () =>
    (await db.selectFrom("AuditLogs").selectAll().where("operation", "<>", "CONTEXT").orderBy("id").execute()).filter((event: any) => event.source === "panel");
  const allEvents = async () => db.selectFrom("AuditLogs").selectAll().orderBy("id").execute();

  test("an edit's prior values are restored, recorded as a Restore UPDATE linked to the original event", async () => {
    await db.updateTable("Product").set({ stock: 9, status: "ARCHIVED" }).where("id", "=", 1).execute();
    const current = await row("Product", 1);

    const outcome = await reverse({
      model: "Product",
      id: "1",
      action: "Restore",
      write: { operation: "UPDATE", values: { stock: 4, status: "PUBLISHED" } },
      expectedVersion: version(current),
      originalEventId: 7,
    });

    expect(outcome).toMatchObject({ model: "Product", id: "1", action: "Restore", operation: "UPDATE", record: { stock: 4, status: "PUBLISHED", name: "Lamp" } });
    expect(await row("Product", 1)).toMatchObject({ stock: 4, status: "PUBLISHED" });
    const [event] = await panelEvents();
    expect(event).toMatchObject({ tableName: "Product", operation: "UPDATE", action: "Restore", actor: ACTOR, affectedCount: 1, originalEventId: 7 });
    expect(JSON.parse(event.payload).records).toEqual([{ key: { id: "1" }, before: { stock: 9, status: "ARCHIVED" }, after: { stock: 4, status: "PUBLISHED" }, uncapturedFields: [] }]);
    // The context marker is gone, as after any panel write.
    expect((await allEvents()).some((e: any) => e.operation === "CONTEXT")).toBe(false);
  });

  test("a record changed since it was reviewed is left as it is", async () => {
    const reviewed = version(await row("Product", 1));
    await db.updateTable("Product").set({ stock: 11 }).where("id", "=", 1).execute();
    const before = await allEvents();

    await expect(
      reverse({ model: "Product", id: "1", action: "Restore", write: { operation: "UPDATE", values: { stock: 4 } }, expectedVersion: reviewed }),
    ).rejects.toMatchObject({ reason: "changed", status: 409, trpcCode: "CONFLICT", message: "This Product record changed since you reviewed it, so nothing was reversed." });
    expect(await row("Product", 1)).toMatchObject({ stock: 11 });
    expect(await allEvents()).toEqual(before);
  });

  test("an Undo of a change reports a later change in its own words", async () => {
    await expect(
      reverse({ model: "Product", id: "1", action: "Undo", write: { operation: "UPDATE", values: { stock: 1 } }, expectedVersion: "stale" }),
    ).rejects.toMatchObject({ reason: "changed", message: "This Product record changed since that change, so nothing was reversed." });
  });

  test("an update or delete without a reviewed version is refused", async () => {
    await expect(reverse({ model: "Product", id: "1", action: "Restore", write: { operation: "UPDATE", values: { stock: 1 } } })).rejects.toMatchObject({
      reason: "changed",
    });
    await expect(reverse({ model: "Category", id: "2", action: "Undo", write: { operation: "DELETE" } })).rejects.toMatchObject({ reason: "changed" });
    expect(await row("Product", 1)).toMatchObject({ stock: 4 });
  });

  test("a created record is removed, recorded as an Undo DELETE", async () => {
    const created = await row("Category", 2);
    const outcome = await reverse({ model: "Category", id: "2", action: "Undo", write: { operation: "DELETE" }, expectedVersion: version(created) });

    expect(outcome).toMatchObject({ operation: "DELETE", record: null });
    expect(await row("Category", 2)).toBeUndefined();
    const [event] = await panelEvents();
    expect(event).toMatchObject({ tableName: "Category", operation: "DELETE", action: "Undo", actor: ACTOR, originalEventId: null });
  });

  test("a record other records refer to isn't removed", async () => {
    const category = await row("Category", 1);
    await expect(
      reverse({ model: "Category", id: "1", action: "Undo", write: { operation: "DELETE" }, expectedVersion: version(category) }),
    ).rejects.toMatchObject({
      reason: "related-records",
      status: 409,
      message: "This Category record can't be removed: other records refer to it (Product (categoryId)). Nothing was changed.",
    });
    expect(await row("Category", 1)).toBeDefined();
    expect(await panelEvents()).toEqual([]);
  });

  test("a deleted record is recreated with its original key and values, recorded as an Undo INSERT", async () => {
    const lamp = await row("Product", 1);
    await db.deleteFrom("Product").where("id", "=", 1).execute();
    await db.insertInto("Product").values({ name: "Desk", price: "5", sellerId: 1, categoryId: 1 }).execute();

    const outcome = await reverse({ model: "Product", id: "1", action: "Undo", write: { operation: "INSERT", values: lamp }, originalEventId: 3 });

    expect(outcome.record).toEqual(lamp);
    expect(await row("Product", 1)).toEqual(lamp);
    const [event] = await panelEvents();
    expect(event).toMatchObject({ tableName: "Product", operation: "INSERT", action: "Undo", originalEventId: 3 });
    expect(JSON.parse(event.payload).records[0].key).toEqual({ id: "1" });
  });

  test("a key already in use again stops the recreation", async () => {
    const lamp = await row("Product", 1);
    await expect(reverse({ model: "Product", id: "1", action: "Undo", write: { operation: "INSERT", values: { ...lamp, name: "Old lamp" } } })).rejects.toMatchObject({
      reason: "key-in-use",
      status: 409,
      message: "Another Product record already has this key, so the deleted record can't be recreated.",
    });
    expect(await row("Product", 1)).toEqual(lamp);
  });

  test("a recreated record whose reference is gone is refused before anything is written", async () => {
    const lamp = await row("Product", 1);
    await db.deleteFrom("Product").where("id", "=", 1).execute();
    await expect(reverse({ model: "Product", id: "1", action: "Undo", write: { operation: "INSERT", values: { ...lamp, sellerId: 99 } } })).rejects.toMatchObject({
      reason: "missing-reference",
      message: "sellerId refers to a User that no longer exists, so this change can't be reversed.",
    });
    expect(await row("Product", 1)).toBeUndefined();
  });

  test("a unique value taken since the change is reported by the database's own constraint", async () => {
    const bo = await row("User", 2);
    await db.deleteFrom("User").where("id", "=", 2).execute();
    await db.insertInto("User").values({ email: "bo@x.io", name: "Another Bo" }).execute();

    await expect(reverse({ model: "User", id: "2", action: "Undo", write: { operation: "INSERT", values: bo } })).rejects.toMatchObject({
      reason: "constraint",
      status: 409,
      message: "Another record already uses a unique value (email) this change would restore. Nothing was changed.",
    });
    expect(await row("User", 2)).toBeUndefined();
  });

  test("the reversal and its audit event commit together: a failed audit write rolls the reversal back", async () => {
    await rawExec(`CREATE TRIGGER refuse_restore BEFORE INSERT ON "AuditLogs" WHEN NEW."action" = 'Restore' AND NEW."affectedCount" > 0
      BEGIN SELECT RAISE(ABORT, 'audit storage refused the event'); END`);
    const current = await row("Product", 1);

    await expect(
      reverse({ model: "Product", id: "1", action: "Restore", write: { operation: "UPDATE", values: { stock: 1 } }, expectedVersion: version(current) }),
    ).rejects.toThrow("audit storage refused the event");
    expect(await row("Product", 1)).toEqual(current);
    expect((await allEvents()).filter((event: any) => event.action === "Restore")).toEqual([]);
  });

  test("a reversal never runs without a verified account", async () => {
    await expect(
      reverse({ actor: null, model: "Product", id: "1", action: "Restore", write: { operation: "UPDATE", values: { stock: 1 } }, expectedVersion: "x" }),
    ).rejects.toMatchObject({ reason: "unauthorized", status: 403, trpcCode: "FORBIDDEN" });
    expect(await row("Product", 1)).toMatchObject({ stock: 4 });
  });

  test("values the panel never keeps, a key change, and unknown columns are refused", async () => {
    const account = await row("Account", 1);
    const expectedVersion = version(account);
    await expect(
      reverse({ model: "Account", id: "1", action: "Restore", write: { operation: "UPDATE", values: { passwordHash: "old" } }, expectedVersion }),
    ).rejects.toMatchObject({ reason: "sensitive", status: 422, message: "This change can't be reversed: it would need the value of passwordHash, which the panel never keeps." });
    await expect(
      reverse({ model: "Account", id: "1", action: "Restore", write: { operation: "UPDATE", values: { id: 5 } }, expectedVersion }),
    ).rejects.toMatchObject({ reason: "unavailable", message: "A change of a record's key can't be reversed." });
    await expect(
      reverse({ model: "Account", id: "1", action: "Restore", write: { operation: "UPDATE", values: { bogus: 1 } }, expectedVersion }),
    ).rejects.toMatchObject({ reason: "invalid", message: "bogus isn't a column of Account" });
    expect(await row("Account", 1)).toEqual(account);

    // A deleted record without a credential value can be recreated; one with it can't.
    await db.deleteFrom("Account").where("id", "=", 1).execute();
    await expect(reverse({ model: "Account", id: "1", action: "Undo", write: { operation: "INSERT", values: account } })).rejects.toMatchObject({ reason: "sensitive" });
    await reverse({ model: "Account", id: "1", action: "Undo", write: { operation: "INSERT", values: { ...account, passwordHash: null } } });
    expect(await row("Account", 1)).toEqual({ ...account, passwordHash: null });
  });

  test("an unknown model or a missing record is reported", async () => {
    await expect(reverse({ model: "Nope", id: "1", action: "Undo", write: { operation: "DELETE" }, expectedVersion: "x" })).rejects.toMatchObject({
      reason: "unknown-model",
      status: 404,
    });
    await expect(reverse({ model: "Product", id: "42", action: "Undo", write: { operation: "DELETE" }, expectedVersion: "x" })).rejects.toMatchObject({
      reason: "missing",
      status: 404,
      message: "This Product record no longer exists.",
    });
  });
});

describe("Prisma", () => {
  const schema = parse(sampleSchema("prisma"), "schema.prisma");
  const dir = tmpDir("prisma");
  generateCRUD(schema, "prisma", "rest", dir);
  const load = () => loadGeneratedModule(dir, "lib/crud/prisma-reversals.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });

  // The fake answers _count from its own tables, as Prisma counts a record's related records.
  function withRelationCounts(fake: ReturnType<typeof fakePrisma>) {
    const original = fake.prisma.$transaction;
    fake.prisma.$transaction = (fn: (tx: any) => Promise<unknown>, options?: unknown) =>
      original(async (tx: any) => {
        const findUnique = tx.category.findUnique;
        tx.category.findUnique = async (args: any) => {
          const found = await findUnique({ where: args.where });
          if (!found || !args.select?._count) return findUnique(args);
          return { _count: { products: tx.product ? (await tx.product.findMany({ where: { categoryId: found.id } })).length : 0 } };
        };
        return fn(tx);
      }, options);
    return fake;
  }

  const seed = () => ({
    category: [
      { id: "c-1", name: "Lighting" },
      { id: "c-2", name: "Empty" },
    ],
    product: [{ id: "p-1", name: "Lamp", stock: 4, categoryId: "c-1", sellerId: "u-1" }],
    user: [{ id: "u-1", email: "ana@x.io", name: "Ana" }],
  });

  test("the relations through which other records refer to a record are its back-relations", () => {
    const { referringPrismaRelations } = load();
    expect(referringPrismaRelations("Category")).toEqual([{ name: "products", list: true }]);
    expect(referringPrismaRelations("Product").map((relation: any) => relation.name)).not.toContain("category");
  });

  test("all three inverses run through the model's delegate in one transaction", async () => {
    const { reversePrismaChange } = load();
    const version = loadGeneratedModule(dir, "lib/crud/duplication.ts").recordVersion;
    const fake = withRelationCounts(fakePrisma(seed(), { withLedger: false }));
    const reverse = (request: Record<string, unknown>) => reversePrismaChange(fake.prisma, { actor: ACTOR, ...request });

    const lamp = fake.tables().product[0];
    const restored = await reverse({ model: "Product", id: "p-1", action: "Restore", write: { operation: "UPDATE", values: { stock: 2 } }, expectedVersion: version(lamp) });
    expect(restored.record).toMatchObject({ id: "p-1", stock: 2 });

    const empty = fake.tables().category[1];
    await reverse({ model: "Category", id: "c-2", action: "Undo", write: { operation: "DELETE" }, expectedVersion: version(empty) });
    expect(fake.tables().category.map((category: any) => category.id)).toEqual(["c-1"]);

    await reverse({ model: "Category", id: "c-2", action: "Undo", write: { operation: "INSERT", values: empty } });
    expect(fake.tables().category[1]).toEqual(empty);
    expect(fake.transactions).toHaveLength(3);
  });

  test("a record with related records isn't removed", async () => {
    const { reversePrismaChange } = load();
    const version = loadGeneratedModule(dir, "lib/crud/duplication.ts").recordVersion;
    const fake = withRelationCounts(fakePrisma(seed(), { withLedger: false }));
    const lighting = fake.tables().category[0];

    await expect(
      reversePrismaChange(fake.prisma, { actor: ACTOR, model: "Category", id: "c-1", action: "Undo", write: { operation: "DELETE" }, expectedVersion: version(lighting) }),
    ).rejects.toMatchObject({ reason: "related-records", message: "This Category record can't be removed: other records refer to it (products). Nothing was changed." });
    expect(fake.tables().category).toHaveLength(2);
  });
});
