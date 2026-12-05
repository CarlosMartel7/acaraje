/**
 * An in-memory Prisma Client for Data Import tests: a delegate per seeded model (by delegate name,
 * e.g. "user") plus the import ledger, answering the import store's findMany queries and create(),
 * with interactive transactions that apply their writes only if the callback resolves. `refuse`
 * makes create() fail like a database constraint would, for rollback tests.
 */
export function fakePrisma(
  seed: Record<string, Record<string, unknown>[]>,
  options: { withLedger?: boolean; refuse?: (model: string, data: Record<string, unknown>) => string | null } = {},
) {
  type Tables = Record<string, Record<string, unknown>[]>;
  let committed: Tables = JSON.parse(JSON.stringify({ acarajeImportBatch: [], ...seed }));
  const created: { model: string; data: Record<string, unknown> }[] = [];
  let nextId = 1;

  const matches = (row: Record<string, unknown>, where: Record<string, any>): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (key === "OR") return (cond as any[]).some((w) => matches(row, w));
      if (cond && typeof cond === "object" && "in" in cond) return cond.in.some((v: unknown) => String(v) === String(row[key]));
      return String(cond) === String(row[key]);
    });

  const client = (tables: Tables, log: typeof created): any =>
    Object.fromEntries(
      Object.keys(tables)
        .filter((name) => options.withLedger !== false || name !== "acarajeImportBatch")
        .map((name) => [
          name,
          {
            findMany: async ({ where, select }: any) =>
              tables[name].filter((r) => matches(r, where)).map((r) => Object.fromEntries(Object.keys(select).map((k) => [k, r[k]]))),
            findUnique: async ({ where, select }: any) => {
              const row = tables[name].find((r) => r.id === where.id);
              return row ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : null;
            },
            create: async ({ data }: any) => {
              const refusal = options.refuse?.(name, data);
              if (refusal) throw new Error(`Invalid \`prisma.${name}.create()\` invocation:\n\n${refusal}`);
              if (name === "acarajeImportBatch" && tables[name].some((r) => r.id === data.id)) {
                throw Object.assign(new Error("Unique constraint failed on the fields: (`id`)"), { code: "P2002" });
              }
              const row = { id: data.id ?? `gen-${nextId++}`, ...data };
              tables[name].push(row);
              if (name !== "acarajeImportBatch") log.push({ model: name, data });
              return row;
            },
            update: async ({ where, data }: any) => {
              const row = tables[name].find((r) => r.id === where.id)!;
              Object.assign(row, data);
              return row;
            },
          },
        ]),
    );

  const pending: typeof created = [];
  const prisma = {
    ...client(committed, created),
    $transaction: async (fn: (tx: any) => Promise<unknown>) => {
      const staged: Tables = Object.fromEntries(Object.entries(committed).map(([k, rows]) => [k, rows.map((r) => ({ ...r }))]));
      pending.length = 0;
      const result = await fn(client(staged, pending));
      committed = staged;
      Object.assign(prisma, client(committed, created));
      created.push(...pending);
      return result;
    },
  };
  return { prisma, created, tables: () => committed };
}
