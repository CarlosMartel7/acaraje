/**
 * Record History's server lookup (templates/lib/audit/record-history.ts): which models a panel
 * can show a record's history for, how a record page's id becomes the key its events store, and
 * what a request for anything else is answered with.
 */
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";

afterAll(cleanupProjects);

const SCHEMA = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Product {
  id    Int    @id @default(autoincrement())
  name  String
  items OrderItem[]
  @@map("products")
}

model Tag {
  slug String @id
  name String
}

model OrderItem {
  orderId   Int
  line      Int
  productId Int
  product   Product @relation(fields: [productId], references: [id])
  @@id([orderId, line])
}

model Credential {
  token String @id
  label String
}

model Log {
  message String
  at      DateTime @unique
}
`;

function lookup(answer: Record<string, unknown>[] = []) {
  const dir = generatedProject({ orm: "prisma", schema: SCHEMA });
  const calls: { sql: string; params: unknown[] }[] = [];
  const module = loadGeneratedModule(dir, "lib/audit/record-history.ts", { "@/lib/prisma": { prisma: {} } });
  const query = async (sql: string, params: unknown[]) => {
    calls.push({ sql, params });
    return answer;
  };
  return { module, query, calls };
}

describe("record identities", () => {
  test("follow the capture triggers: the mapped table and its single primary-key column", () => {
    const { module } = lookup();
    expect(module.AUDIT_RECORD_IDENTITIES).toEqual({
      Product: { identifiable: true, table: "products", primaryKey: ["id"], integerKey: true },
      Tag: { identifiable: true, table: "Tag", primaryKey: ["slug"], integerKey: false },
      OrderItem: { identifiable: false, table: "OrderItem", reason: "its primary key spans several columns" },
      Credential: { identifiable: false, table: "Credential", reason: "its primary key is a column audit events never store" },
      Log: { identifiable: false, table: "Log", reason: "it has no primary key" },
    });
    expect(module.auditRecordIdentity("product")).toBe(module.AUDIT_RECORD_IDENTITIES.Product);
    expect(module.auditRecordIdentity("Missing")).toBeNull();
  });

  test("a record page's id becomes the key events store: integers as their canonical text, other keys as they are", () => {
    const { module } = lookup();
    const { Product, Tag } = module.AUDIT_RECORD_IDENTITIES;
    expect(module.canonicalRecordKey(Product, "042")).toEqual({ id: "42" });
    expect(module.canonicalRecordKey(Product, "9007199254740993")).toEqual({ id: "9007199254740993" });
    expect(module.canonicalRecordKey(Product, "4.2")).toBeNull();
    expect(module.canonicalRecordKey(Product, "")).toBeNull();
    expect(module.canonicalRecordKey(Tag, "Mixed Case ")).toEqual({ slug: "Mixed Case " });
  });
});

describe("lookUpRecordHistory", () => {
  test("a model outside the panel is not found and an id that can't be the key is invalid, before any query", async () => {
    const { module, query, calls } = lookup();
    expect(await module.lookUpRecordHistory(query, { model: "Secrets", id: "1", limit: 20 })).toEqual({ ok: false, status: 404, error: expect.any(String) });
    expect(await module.lookUpRecordHistory(query, { model: "Product", id: "abc", limit: 20 })).toEqual({ ok: false, status: 400, error: expect.any(String) });
    expect(calls).toEqual([]);
  });

  test("an unidentifiable model answers why, with the setup, and reads no events", async () => {
    const { module, query, calls } = lookup();
    const lookedUp = await module.lookUpRecordHistory(query, { model: "OrderItem", id: "1", limit: 20 });
    expect(lookedUp).toEqual({
      ok: true,
      result: { setup: { state: "unconfigured" }, identity: null, unidentifiable: expect.stringContaining("spans several columns"), events: [], nextCursor: null, previousRecord: null },
    });
    expect(calls).toHaveLength(1);
  });

  test("an identifiable record is read by its table and canonical key", async () => {
    const { module, query } = lookup();
    const lookedUp = await module.lookUpRecordHistory(query, { model: "product", id: "0042", limit: 20 });
    expect(lookedUp).toEqual({ ok: true, result: expect.objectContaining({ identity: { table: "products", key: { id: "42" } }, unidentifiable: null }) });
  });
});
