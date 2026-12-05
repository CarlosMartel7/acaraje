/**
 * Just enough of a PrismaClient for the duplication workflow: delegates over in-memory tables with
 * generated `id-N` keys, @unique enforcement (P2002), deletes, and interactive transactions that
 * only commit when their work succeeds. `delegates` names the client's model delegates
 * ("product", "acarajeDuplication", ...); `uniques` lists each delegate's unique columns (the
 * ledger's confirmation is always unique).
 */
export function fakePrisma(delegates: string[], uniques: Record<string, string[]> = {}) {
  const tables: Record<string, any[]> = Object.fromEntries(delegates.map((name) => [name, []]));
  let nextId = 1;
  const hooks: { beforeCreate?: (delegate: string, data: any) => void } = {};
  const transactions: any[] = [];

  const matches = (row: any, where: any) => Object.entries(where).every(([k, v]) => row[k] === v);
  const delegate = (name: string, db: () => Record<string, any[]>) => ({
    findUnique: async ({ where }: any) => db()[name].find((r) => matches(r, where)) ?? null,
    findFirst: async ({ where }: any) => db()[name].find((r) => matches(r, where)) ?? null,
    findMany: async () => [...db()[name]],
    create: async ({ data }: any) => {
      hooks.beforeCreate?.(name, data);
      const record = name === "acarajeDuplication" ? { createdAt: new Date(), ...data } : { id: `id-${nextId++}`, createdAt: new Date(), ...data };
      for (const key of [...(uniques[name] ?? []), ...(name === "acarajeDuplication" ? ["confirmation"] : [])]) {
        // Like a unique index, this sees the transaction's own rows and rows other requests committed.
        if ([...db()[name], ...tables[name]].some((r) => r[key] === record[key])) {
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { target: [key] } });
        }
      }
      db()[name].push(record);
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
      // Writes go to a working copy that only joins the committed tables if the work succeeds.
      const working = JSON.parse(JSON.stringify(tables));
      const tx: any = {};
      for (const name of delegates) tx[name] = delegate(name, () => working);
      const result = await work(tx);
      for (const name of delegates) {
        tables[name] = [...tables[name], ...working[name].filter((r: any) => !tables[name].some((c: any) => JSON.stringify(c) === JSON.stringify(r)))];
      }
      return result;
    },
  };
  for (const name of delegates) client[name] = delegate(name, () => tables);
  return client;
}
