/**
 * Just enough of a PrismaClient for the duplication workflow: delegates over in-memory tables,
 * @unique enforcement (P2002), deletes, and interactive transactions that only commit when their
 * work succeeds. `delegates` names the client's model delegates ("product", "user", ...);
 * `uniques` lists each delegate's unique columns; `keys` gives a delegate an autoincrement Int or
 * BigInt key instead of the default generated `id-N` text key.
 *
 * Like Prisma, lookups are type-strict: `findUnique({ where: { id: "1" } })` doesn't find id 1.
 */
export function fakePrisma(
  delegates: string[],
  uniques: Record<string, string[]> = {},
  keys: Record<string, "int" | "bigint"> = {},
) {
  const tables: Record<string, any[]> = Object.fromEntries(delegates.map((name) => [name, []]));
  let nextTextId = 1;
  const hooks: { beforeCreate?: (delegate: string, data: any) => void } = {};
  const transactions: any[] = [];

  // An autoincrement key continues from the highest committed or in-transaction key.
  const nextKey = (name: string, rows: any[]) => {
    const kind = keys[name];
    if (kind === "int") return Math.max(0, ...[...rows, ...tables[name]].map((r) => Number(r.id))) + 1;
    if (kind === "bigint") return [...rows, ...tables[name]].reduce((max, r) => (r.id > max ? r.id : max), 0n) + 1n;
    return `id-${nextTextId++}`;
  };

  const matches = (row: any, where: any) => Object.entries(where).every(([k, v]) => row[k] === v);
  const delegate = (name: string, db: () => Record<string, any[]>, created?: Record<string, any[]>) => ({
    findUnique: async ({ where }: any) => db()[name].find((r) => matches(r, where)) ?? null,
    findFirst: async ({ where }: any) => db()[name].find((r) => matches(r, where)) ?? null,
    findMany: async () => [...db()[name]],
    create: async ({ data }: any) => {
      hooks.beforeCreate?.(name, data);
      const record = { id: nextKey(name, db()[name]), createdAt: new Date(), ...data };
      for (const key of uniques[name] ?? []) {
        // Like a unique index, this sees the transaction's own rows and rows other requests committed.
        if ([...db()[name], ...tables[name]].some((r) => r[key] === record[key])) {
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { target: [key] } });
        }
      }
      db()[name].push(record);
      created?.[name].push(record);
      return record;
    },
    delete: async ({ where }: any) => {
      const index = db()[name].findIndex((r) => matches(r, where));
      if (index < 0) throw Object.assign(new Error("Record to delete does not exist."), { code: "P2025" });
      return db()[name].splice(index, 1)[0];
    },
  });

  const client: any = {
    tables: () => tables,
    hooks,
    transactions,
    $transaction: async (work: (tx: any) => Promise<any>, options: any) => {
      transactions.push(options);
      // Writes go to a working copy; the rows they created join the committed tables only if the
      // work succeeds.
      const working = structuredClone(tables);
      const created: Record<string, any[]> = Object.fromEntries(delegates.map((name) => [name, []]));
      const tx: any = {};
      for (const name of delegates) tx[name] = delegate(name, () => working, created);
      const result = await work(tx);
      for (const name of delegates) tables[name].push(...created[name]);
      return result;
    },
  };
  for (const name of delegates) client[name] = delegate(name, () => tables);
  return client;
}
