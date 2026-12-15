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
 * - `hooks.beforeUpdate`: runs before each updateMany (see its type).
 * - `hooks.queryRaw`: answers raw queries the test recognizes (see its type).
 * - `transactions`: the options each $transaction call was given.
 * - `raw`: every raw statement. The database has no AuditLogs table, so Audit Logs' presence check
 *   answers 0 and no context marker is written.
 */
export function fakePrisma(seed: Tables, options: FakePrismaOptions = {}) {
  const copy = (tables: Tables): Tables => Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.map((r) => ({ ...r }))]));
  let committed: Tables = copy({ [LEDGER]: [], ...seed });
  const created: { model: string; data: Row }[] = [];
  const hooks: {
    beforeCreate?: (model: string, data: Row) => void;
    /**
     * Runs before each updateMany with the rows it sees (a transaction's own); throw from it to
     * fail an update part-way, change a row to simulate a concurrent edit, or return "skip" to
     * leave the matching rows unwritten and count none, as a trigger that skips a row does.
     */
    beforeUpdate?: (model: string, where: Record<string, unknown>, data: Row, rows: Row[]) => void | "skip";
    /** Answers a raw query ($queryRawUnsafe) the test recognizes; undefined leaves the default answer. */
    queryRaw?: (sql: string, params: unknown[]) => unknown[] | undefined;
  } = {};
  const transactions: unknown[] = [];
  const raw: RawStatement[] = [];
  const rawClient = (inTransaction: boolean) => ({
    $queryRawUnsafe: async (sql: string, ...params: unknown[]) => {
      raw.push({ sql, params, inTransaction });
      return hooks.queryRaw?.(sql, params) ?? [{ present: 0 }];
    },
    $executeRawUnsafe: async (sql: string, ...params: unknown[]) => {
      raw.push({ sql, params, inTransaction });
      return 0;
    },
  });
  let nextTextId = 1;

  // Prisma's where: AND/OR/NOT, plain equality, and the scalar filters the panel's filter adapter
  // (lib/crud/prisma-filters.ts) emits. Comparisons are type-strict, like Prisma's; text filters
  // honor mode: "insensitive".
  const comparable = (v: unknown) => (v instanceof Date ? v.getTime() : v);
  const scalarMatches = (value: unknown, cond: Record<string, any>): boolean => {
    const fold = (v: unknown) => (cond.mode === "insensitive" && typeof v === "string" ? v.toLowerCase() : v);
    return Object.entries(cond).every(([op, arg]) => {
      const a = comparable(value) as any;
      const b = comparable(arg) as any;
      switch (op) {
        case "mode": return true;
        case "in": return (arg as unknown[]).some((v) => comparable(v) === a);
        case "equals": return fold(a) === fold(b);
        case "not": return arg && typeof arg === "object" && !(arg instanceof Date) ? !scalarMatches(value, arg) : fold(a) !== fold(b);
        case "gt": return a !== null && a > b;
        case "gte": return a !== null && a >= b;
        case "lt": return a !== null && a < b;
        case "lte": return a !== null && a <= b;
        case "contains": return typeof a === "string" && (fold(a) as string).includes(fold(b) as string);
        case "startsWith": return typeof a === "string" && (fold(a) as string).startsWith(fold(b) as string);
        case "endsWith": return typeof a === "string" && (fold(a) as string).endsWith(fold(b) as string);
        default: throw new Error(`fakePrisma: unsupported filter ${op}`);
      }
    });
  };
  const matches = (row: Row, where: Record<string, any> = {}): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (key === "OR") return (cond as Record<string, any>[]).some((w) => matches(row, w));
      if (key === "AND") return (Array.isArray(cond) ? cond : [cond]).every((w: Record<string, any>) => matches(row, w));
      if (key === "NOT") return !(Array.isArray(cond) ? cond : [cond]).some((w: Record<string, any>) => matches(row, w));
      if (cond && typeof cond === "object" && !(cond instanceof Date)) return scalarMatches(row[key], cond);
      return comparable(cond) === comparable(row[key]);
    });
  const ordered = (rows: Row[], orderBy?: Record<string, "asc" | "desc"> | Record<string, "asc" | "desc">[]) => {
    const keys = orderBy ? (Array.isArray(orderBy) ? orderBy : [orderBy]).flatMap((o) => Object.entries(o)) : [];
    return keys.length === 0
      ? rows
      : [...rows].sort((x, y) => {
          for (const [key, dir] of keys) {
            const a = comparable(x[key]) as any;
            const b = comparable(y[key]) as any;
            if (a !== b) return (a < b ? -1 : 1) * (dir === "desc" ? -1 : 1);
          }
          return 0;
        });
  };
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
            findMany: async ({ where, select, orderBy, take }: any = {}) =>
              ordered(tables()[name].filter((r) => matches(r, where)), orderBy)
                .slice(0, take ?? undefined)
                .map((r) => pick(r, select)),
            count: async ({ where }: any = {}) => tables()[name].filter((r) => matches(r, where)).length,
            updateMany: async ({ where, data }: any) => {
              if (hooks.beforeUpdate?.(name, where, data, tables()[name]) === "skip") return { count: 0 };
              const rows = tables()[name].filter((r) => matches(r, where));
              const uniques = options.uniques?.[name] ?? [];
              for (const row of rows) {
                for (const key of uniques) {
                  if (key in data && tables()[name].some((r) => r !== row && r[key] === data[key])) {
                    throw Object.assign(new Error(`Unique constraint failed on the fields: (\`${key}\`)`), { code: "P2002", meta: { target: [key] } });
                  }
                }
                Object.assign(row, data);
              }
              return { count: rows.length };
            },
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
