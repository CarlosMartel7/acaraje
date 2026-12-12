import { code, imp } from "ts-poet";

const Kysely = imp("t:Kysely@kysely");
const ExpressionBuilder = imp("t:ExpressionBuilder@kysely");
const Expression = imp("t:Expression@kysely");
const SqlBool = imp("t:SqlBool@kysely");
const previewBulkUpdate = imp("previewBulkUpdate@@/lib/crud/bulk-records");
const BulkPreviewResult = imp("t:BulkPreviewResult@@/lib/crud/bulk-records");
const BulkReader = imp("t:BulkReader@@/lib/crud/bulk-records");
const BulkWhere = imp("t:BulkWhere@@/lib/crud/bulk-records");
const buildKyselyFilter = imp("buildKyselyFilter@@/lib/crud/kysely-filters");

// Written to lib/crud/kysely-bulk-update.ts for orm "pure-sql": the Bulk Update workflow
// (lib/crud/bulk-records.ts) over Kysely.
const writeKyselyBulkUpdate = () => code`
export type BulkDialect = "postgresql" | "mysql" | "sqlite";

export interface KyselyBulkOptions {
  /** The model's table (pure-SQL models are named after their tables). */
  model: string;
  request: unknown;
  /** The most records one attempt may change. */
  limit: number;
  dialect: BulkDialect;
}

/** An id as the drivers bind it: a bigint id travels as its digits. */
function driverId(id: string | number | bigint): string | number {
  return typeof id === "bigint" ? id.toString() : id;
}

/** The condition of a bulk read on \`table\`: these ids, matching this filter (an empty AND, 1 = 1, for every record). */
export function kyselyBulkCondition(eb: ${ExpressionBuilder}<any, any>, where: ${BulkWhere}, table: string, dialect: BulkDialect): ${Expression}<${SqlBool}> {
  const conditions: ${Expression}<${SqlBool}>[] = [];
  if (where.ids) conditions.push(eb("id", "in", where.ids.map(driverId)));
  if (where.filter) conditions.push(${buildKyselyFilter}(eb, where.filter, table, dialect));
  return eb.and(conditions);
}

/** Reads the table's records through \`db\` (the client, or a transaction). */
export function kyselyBulkReader(db: ${Kysely}<any>, table: string, dialect: BulkDialect): ${BulkReader} {
  return {
    count: async (where) => {
      const row = await db
        .selectFrom(table)
        .select((eb) => eb.fn.countAll<number | string | bigint>().as("count"))
        .where((eb) => kyselyBulkCondition(eb, where, table, dialect))
        .executeTakeFirst();
      return Number(row?.count ?? 0);
    },
    read: async (where, columns) =>
      (await db
        .selectFrom(table)
        .select(columns as any)
        .where((eb) => kyselyBulkCondition(eb, where, table, dialect))
        .orderBy("id")
        .execute()) as Record<string, unknown>[],
  };
}

/** The read-only review of a bulk change (see lib/crud/bulk-records.ts). */
export function previewKyselyBulkUpdate(db: ${Kysely}<any>, options: KyselyBulkOptions): Promise<${BulkPreviewResult}> {
  return ${previewBulkUpdate}({
    model: options.model,
    request: options.request,
    limit: options.limit,
    reader: kyselyBulkReader(db, options.model, options.dialect),
  });
}
`;

export default writeKyselyBulkUpdate;
