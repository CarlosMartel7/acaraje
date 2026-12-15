/**
 * Stand-ins for the Prisma client an export route reads through: a client whose $transaction
 * records its options and runs the callback against the same client, and model delegates that
 * page like Prisma (skip/take) while recording every call.
 */

export interface RecordingDelegate {
  calls: { count: any[]; findMany: any[] };
  /** Rows returned by findMany so far, across every batch. */
  fetched: () => number;
  count: (args: any) => Promise<number>;
  findMany: (args: any) => Promise<Record<string, unknown>[]>;
}

/** A delegate over 'rows' (already in the requested order) that honours skip and take. */
export function recordingDelegate(rows: Record<string, unknown>[], count = rows.length): RecordingDelegate {
  const calls = { count: [] as any[], findMany: [] as any[] };
  let fetched = 0;
  return {
    calls,
    fetched: () => fetched,
    count: async (args) => (calls.count.push(args), count),
    findMany: async (args) => {
      calls.findMany.push(args);
      const page = rows.slice(args.skip ?? 0, (args.skip ?? 0) + (args.take ?? rows.length));
      fetched += page.length;
      return page;
    },
  };
}

/** A Prisma client holding 'delegates'; 'transactions' records the options of every $transaction. */
export function prismaClientStub(delegates: Record<string, unknown>) {
  const transactions: any[] = [];
  const client: Record<string, unknown> = {
    ...delegates,
    $transaction: async (run: (tx: unknown) => Promise<unknown>, options: unknown) => {
      transactions.push(options);
      return run(client);
    },
  };
  return { client, transactions };
}
