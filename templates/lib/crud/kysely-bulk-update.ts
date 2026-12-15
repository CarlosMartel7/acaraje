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
const sql = imp("sql@kysely");
const commitBulkUpdate = imp("commitBulkUpdate@@/lib/crud/bulk-records");
const bulkModel = imp("bulkModel@@/lib/crud/bulk-records");
const BulkCommitResult = imp("t:BulkCommitResult@@/lib/crud/bulk-records");
const BulkUpdateRules = imp("t:BulkUpdateRules@@/lib/crud/bulk-records");
const BulkTableIdentity = imp("t:BulkTableIdentity@@/lib/crud/bulk-records");
const bulkTableIdentity = imp("bulkTableIdentity@@/lib/crud/bulk-records");
const BULK_TABLE_IDENTITY_SQL = imp("BULK_TABLE_IDENTITY_SQL@@/lib/crud/bulk-records");
const describeKyselyError = imp("describeKyselyError@@/lib/crud/kysely-duplication");
const AuditContext = imp("t:AuditContext@@/lib/audit/context");
const prepareAuditContext = imp("prepareAuditContext@@/lib/audit/context");
const openAuditContext = imp("openAuditContext@@/lib/audit/context");
const closeAuditContext = imp("closeAuditContext@@/lib/audit/context");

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
  /** The model's custom update rules, or null while they still have to be integrated. */
  rules: ${BulkUpdateRules} | null;
}

export interface KyselyBulkCommitOptions extends KyselyBulkOptions {
  /** Carried to the audit triggers: who updates, as an Update. */
  audit: ${AuditContext};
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

/**
 * Reads the table's records through \`db\` (the client, or a transaction). With \`lock\`, the rows
 * read are locked until the transaction ends (FOR UPDATE), on PostgreSQL and MySQL; SQLite locks
 * the whole database for a writing transaction instead.
 */
export function kyselyBulkReader(db: ${Kysely}<any>, table: string, dialect: BulkDialect, lock = false): ${BulkReader} {
  return {
    count: async (where) => {
      const row = await db
        .selectFrom(table)
        .select((eb) => eb.fn.countAll<number | string | bigint>().as("count"))
        .where((eb) => kyselyBulkCondition(eb, where, table, dialect))
        .executeTakeFirst();
      return Number(row?.count ?? 0);
    },
    read: async (where, columns, limit) => {
      let query = db
        .selectFrom(table)
        .select(columns as any)
        .where((eb) => kyselyBulkCondition(eb, where, table, dialect))
        .orderBy("id");
      if (limit !== undefined) query = query.limit(limit);
      return (await (lock && dialect !== "sqlite" ? query.forUpdate() : query).execute()) as Record<string, unknown>[];
    },
  };
}

/** The read-only review of a bulk change (see lib/crud/bulk-records.ts). */
export function previewKyselyBulkUpdate(db: ${Kysely}<any>, options: KyselyBulkOptions): Promise<${BulkPreviewResult}> {
  return ${previewBulkUpdate}({
    model: options.model,
    request: options.request,
    limit: options.limit,
    reader: kyselyBulkReader(db, options.model, options.dialect),
    rules: options.rules,
  });
}

/**
 * A canonical bulk value (see readBulkValue) as the driver binds it: SQLite takes booleans as 1/0,
 * MySQL's DATETIME takes "YYYY-MM-DD HH:MM:SS" (UTC, like every date the panel writes).
 */
function driverValue(kind: string, value: unknown, dialect: BulkDialect): unknown {
  if (value === null) return null;
  if (dialect === "sqlite" && kind === "boolean") return value ? 1 : 0;
  if (dialect === "mysql" && kind === "datetime") return (value as string).replace("T", " ").replace(/Z$/, "");
  return value;
}

/** The model's table as this database identifies it, for naming its triggers. */
async function kyselyTableIdentity(db: ${Kysely}<any>, table: string, dialect: BulkDialect): Promise<${BulkTableIdentity} | null> {
  if (dialect === "sqlite") return ${bulkTableIdentity}(dialect, table, []);
  let query;
  if (dialect === "postgresql") {
    // The shared text, with the table's name bound where it takes its one parameter.
    const [before, after] = ${BULK_TABLE_IDENTITY_SQL}.postgresql.split("$1");
    query = ${sql}<Record<string, unknown>>\`\${${sql}.raw(before)}\${table}\${${sql}.raw(after)}\`;
  } else {
    query = ${sql}<Record<string, unknown>>\`\${${sql}.raw(${BULK_TABLE_IDENTITY_SQL}.mysql)}\`;
  }
  const { rows } = await query.execute(db);
  return ${bulkTableIdentity}(dialect, table, rows);
}

/** Why the table can't run an attempt atomically: on MySQL, a storage engine without transactions. */
async function unsupportedTable(db: ${Kysely}<any>, table: string, dialect: BulkDialect): Promise<string | null> {
  if (dialect !== "mysql") return null;
  const { rows } = await ${sql}<{ engine: string | null }>\`SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = \${table}\`.execute(db);
  const engine = rows[0]?.engine;
  return engine && engine.toUpperCase() !== "INNODB"
    ? "Bulk Update needs a transactional table, and " + table + " uses the " + engine + " storage engine, which can't roll back a failed update"
    : null;
}

/**
 * Commits a reviewed bulk change in one transaction (see lib/crud/bulk-records.ts). The reviewed
 * rows are read with FOR UPDATE where the database has it, so they can't change before they are
 * written; each is then updated by id.
 */
export async function commitKyselyBulkUpdate(db: ${Kysely}<any>, options: KyselyBulkCommitOptions): Promise<${BulkCommitResult}> {
  const { dialect, model } = options;
  const config = ${bulkModel}(model);
  const kinds = new Map(config.available ? config.fields.map((f) => [f.name, f.kind]) : []);

  return ${commitBulkUpdate}({
    model,
    request: options.request,
    limit: options.limit,
    rules: options.rules,
    reader: kyselyBulkReader(db, model, dialect),
    unsupported: () => unsupportedTable(db, model, dialect),
    transaction: async (work, recorded) => {
      const prepared = await ${prepareAuditContext}(db, options.audit);
      const { outcome, events } = await db.transaction().execute(async (trx) => {
        const audited = await ${openAuditContext}(trx, prepared);
        const outcome = await work({
          tx: trx,
          reader: kyselyBulkReader(trx, model, dialect, true),
          table: () => kyselyTableIdentity(trx, model, dialect),
          update: async (id, values) => {
            const row = Object.fromEntries(Object.entries(values).map(([field, value]) => [field, driverValue(kinds.get(field) ?? "", value, dialect)]));
            const result = await trx.updateTable(model).set(row).where("id", "=", driverId(id)).executeTakeFirst();
            // The row is locked (or, on SQLite, the database is) since it was read in this
            // transaction, so it is still there: an update that counts no row was skipped by a
            // trigger (SQLite's RAISE(IGNORE), a PostgreSQL BEFORE trigger returning NULL). MySQL's
            // triggers can't skip a row, only fail it, and its count leaves out rows whose stored
            // value didn't change, so it isn't checked there.
            return dialect === "mysql" || Number(result.numUpdatedRows) === 1;
          },
        });
        return { outcome, events: await ${closeAuditContext}(trx, audited) };
      });
      recorded?.(events);
      return outcome;
    },
    describeError: ${describeKyselyError},
  });
}
`;

export default writeKyselyBulkUpdate;
