type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

export type FakePrismaOptions = {
  /** Expose the Data Import ledger (acarajeImportBatch) as a delegate. Default true. */
  withLedger?: boolean;
  /** Makes create() fail like a database constraint would, for rollback tests. */
  refuse?: (model: string, data: Row) => string | null;
  /** Each delegate's unique columns, enforced like a unique index (P2002). */
  uniques?: Record<string, string[]>;
  /** Gives a delegate an autoincrement Int or BigInt key instead of a generated `gen-N` text key. */
  keys?: Record<string, "int" | "bigint">;
};

/** A raw statement the panel ran (Audit Logs' context marker), and whether inside a transaction. */
export type RawStatement = { sql: string; params: unknown[]; inTransaction: boolean };

const LEDGER = "acarajeImportBatch";

/**
 * An in-memory Prisma Client for the Data Import and Record Duplication tests: a delegate per
 * seeded model (by delegate name, e.g. "user") plus the import ledger, answering findMany,
 * findUnique, findFirst, create, update and delete, with interactive transactions that apply their
 * writes only if the callback resolves.
 *
 * Like Prisma, comparisons are type-strict: `findUnique({ where: { id: "1" } })` doesn't find id 1.
 *
 * - `created`: every committed create outside the ledger, in order.
 * - `tables()`: the committed rows.
 * - `hooks.beforeCreate`: runs before each create; throw from it to fail an insert part-way.
 * - `transactions`: the options each $transaction call was given.
 * - `raw`: every raw statement. The database has no AuditLogs table, so Audit Logs' presence check
 *   answers 0 and no context marker is written.
 */
export function fakePrisma(seed: Tables, options: FakePrismaOptions = {}) {
  const copy = (tables: Tables): Tables => Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.map((r) => ({ ...r }))]));
  let committed: Tables = copy({ [LEDGER]: [], ...seed });
  const created: { model: string; data: Row }[] = [];
  const hooks: { beforeCreate?: (model: string, data: Row) => void } = {};
  const transactions: unknown[] = [];
  const raw: RawStatement[] = [];
  const rawClient = (inTransaction: boolean) => ({
    $queryRawUnsafe: async (sql: string, ...params: unknown[]) => {
      raw.push({ sql, params, inTransaction });
      return [{ present: 0 }];
    },
    $executeRawUnsafe: async (sql: string, ...params: unknown[]) => {
      raw.push({ sql, params, inTransaction });
      return 0;
    },
  });
  let nextTextId = 1;

  const matches = (row: Row, where: Record<string, any> = {}): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (key === "OR") return (cond as Record<string, any>[]).some((w) => matches(row, w));
      if (cond && typeof cond === "object" && "in" in cond) return (cond.in as unknown[]).some((v) => v === row[key]);
      return cond === row[key];
    });
  const pick = (row: Row, select?: Record<string, unknown>) =>
    select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row;

  const nextKey = (name: string, rows: Row[]) => {
    const kind = options.keys?.[name];
    if (kind === "int") return Math.max(0, ...rows.map((r) => Number(r.id))) + 1;
    if (kind === "bigint") return rows.reduce<bigint>((max, r) => (typeof r.id === "bigint" && r.id > max ? r.id : max), 0n) + 1n;
    return `gen-${nextTextId++}`;
  };

  // The delegates over `tables()`, logging creates to `log`.
  const client = (tables: () => Tables, log: typeof created): Record<string, any> =>
    Object.fromEntries(
      Object.keys(tables())
        .filter((name) => options.withLedger !== false || name !== LEDGER)
        .map((name) => [
          name,
          {
            findMany: async ({ where, select }: any = {}) => tables()[name].filter((r) => matches(r, where)).map((r) => pick(r, select)),
            findUnique: async ({ where, select }: any) => {
              const row = tables()[name].find((r) => matches(r, where));
              return row ? pick(row, select) : null;
            },
            findFirst: async ({ where, select }: any = {}) => {
              const row = tables()[name].find((r) => matches(r, where));
              return row ? pick(row, select) : null;
            },
            create: async ({ data }: any) => {
              hooks.beforeCreate?.(name, data);
              const refusal = options.refuse?.(name, data);
              if (refusal) throw new Error(`Invalid \`prisma.${name}.create()\` invocation:\n\n${refusal}`);
              const rows = tables()[name];
              const row = { id: data.id ?? nextKey(name, rows), ...data };
              const uniques = name === LEDGER ? ["id"] : (options.uniques?.[name] ?? []);
              for (const key of uniques) {
                if (rows.some((r) => r[key] === row[key])) {
                  throw Object.assign(new Error(`Unique constraint failed on the fields: (\`${key}\`)`), { code: "P2002", meta: { target: [key] } });
                }
              }
              rows.push(row);
              if (name !== LEDGER) log.push({ model: name, data });
              return row;
            },
            update: async ({ where, data }: any) => {
              const row = tables()[name].find((r) => matches(r, where));
              if (!row) throw Object.assign(new Error("Record to update not found."), { code: "P2025" });
              Object.assign(row, data);
              return row;
            },
            delete: async ({ where }: any) => {
              const rows = tables()[name];
              const index = rows.findIndex((r) => matches(r, where));
              if (index < 0) throw Object.assign(new Error("Record to delete does not exist."), { code: "P2025" });
              return rows.splice(index, 1)[0];
            },
            deleteMany: async ({ where }: any = {}) => {
              const rows = tables()[name];
              const kept = rows.filter((r) => !matches(r, where));
              const count = rows.length - kept.length;
              rows.splice(0, rows.length, ...kept);
              return { count };
            },
          },
        ]),
    );

  const prisma: Record<string, any> = {
    ...client(() => committed, created),
    ...rawClient(false),
    $transaction: async (fn: (tx: any) => Promise<unknown>, transactionOptions?: unknown) => {
      transactions.push(transactionOptions);
      const staged = copy(committed);
      const pending: typeof created = [];
      const result = await fn({ ...client(() => staged, pending), ...rawClient(true) });
      committed = staged;
      created.push(...pending);
      return result;
    },
  };
  return { prisma, created, tables: () => committed, hooks, transactions, raw };
}
