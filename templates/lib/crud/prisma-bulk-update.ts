import { code, imp } from "ts-poet";

const previewBulkUpdate = imp("previewBulkUpdate@@/lib/crud/bulk-records");
const BulkPreviewResult = imp("t:BulkPreviewResult@@/lib/crud/bulk-records");
const BulkReader = imp("t:BulkReader@@/lib/crud/bulk-records");
const BulkWhere = imp("t:BulkWhere@@/lib/crud/bulk-records");
const buildPrismaWhere = imp("buildPrismaWhere@@/lib/crud/prisma-filters");
const commitBulkUpdate = imp("commitBulkUpdate@@/lib/crud/bulk-records");
const bulkModel = imp("bulkModel@@/lib/crud/bulk-records");
const BulkCommitResult = imp("t:BulkCommitResult@@/lib/crud/bulk-records");
const BulkUpdateRules = imp("t:BulkUpdateRules@@/lib/crud/bulk-records");
const bulkTableIdentity = imp("bulkTableIdentity@@/lib/crud/bulk-records");
const BULK_TABLE_IDENTITY_SQL = imp("BULK_TABLE_IDENTITY_SQL@@/lib/crud/bulk-records");
const describePrismaError = imp("describePrismaError@@/lib/crud/prisma-duplication");
const auditedTransactionEvents = imp("auditedTransactionEvents@@/lib/audit/context");
const AuditContext = imp("t:AuditContext@@/lib/audit/context");

// Written to lib/crud/prisma-bulk-update.ts for orm "prisma": the Bulk Update workflow
// (lib/crud/bulk-records.ts) over Prisma.
const writePrismaBulkUpdate = () => code`
export interface PrismaBulkOptions {
  model: string;
  /** The model's Prisma client delegate, e.g. "employee". */
  delegate: string;
  request: unknown;
  /** The most records one attempt may change. */
  limit: number;
  /** Prisma's \`mode: "insensitive"\` for text filters; its SQLite connector rejects it. */
  caseInsensitive: boolean;
  /** The model's custom update rules, or null while they still have to be integrated. */
  rules: ${BulkUpdateRules} | null;
}

export interface PrismaBulkCommitOptions extends PrismaBulkOptions {
  /** The model's table (its @@map name), for the storage-engine check on MySQL and its triggers. */
  table: string;
  /** The datasource provider. */
  provider: string;
  /** Carried to the audit triggers: who updates, as an Update. */
  audit: ${AuditContext};
}

/** The Prisma 'where' for a bulk read: these ids, matching this filter. */
export function prismaBulkWhere(where: ${BulkWhere}, caseInsensitive: boolean): Record<string, unknown> {
  const conditions: Record<string, unknown>[] = [];
  if (where.ids) conditions.push({ id: { in: where.ids } });
  if (where.filter) conditions.push(${buildPrismaWhere}(where.filter, caseInsensitive));
  return conditions.length > 0 ? { AND: conditions } : {};
}

/**
 * Reads the model's records through \`client\` (the PrismaClient, or a transaction client). It is
 * reached by delegate name, so it is typed loosely here, like the generated handlers' casts.
 */
export function prismaBulkReader(client: any, delegate: string, caseInsensitive: boolean): ${BulkReader} {
  return {
    count: (where) => client[delegate].count({ where: prismaBulkWhere(where, caseInsensitive) }),
    read: (where, columns, limit) =>
      client[delegate].findMany({
        where: prismaBulkWhere(where, caseInsensitive),
        select: Object.fromEntries(columns.map((column) => [column, true])),
        orderBy: { id: "asc" },
        ...(limit !== undefined ? { take: limit } : {}),
      }),
  };
}

/** The read-only review of a bulk change (see lib/crud/bulk-records.ts). */
export function previewPrismaBulkUpdate(prisma: any, options: PrismaBulkOptions): Promise<${BulkPreviewResult}> {
  return ${previewBulkUpdate}({
    model: options.model,
    request: options.request,
    limit: options.limit,
    reader: prismaBulkReader(prisma, options.delegate, options.caseInsensitive),
    rules: options.rules,
  });
}

/** A canonical bulk value (see readBulkValue) as Prisma takes it. */
function prismaValue(kind: string, value: unknown): unknown {
  if (value === null) return null;
  if (kind === "bigint") return BigInt(value as string);
  // A date-only column (@db.Date) takes the calendar date as UTC midnight.
  if (kind === "date") return new Date((value as string) + "T00:00:00.000Z");
  return value;
}

/**
 * Commits a reviewed bulk change in one interactive transaction (see lib/crud/bulk-records.ts).
 * Prisma can't lock rows it reads, so each record is written with a guarded updateMany: by id, only
 * while its written fields still hold the values read in this transaction (and it still matches
 * the filter). One that no longer does rolls the whole attempt back.
 */
export function commitPrismaBulkUpdate(prisma: any, options: PrismaBulkCommitOptions): Promise<${BulkCommitResult}> {
  const { delegate, caseInsensitive } = options;
  const config = ${bulkModel}(options.model);
  const kinds = new Map(config.available ? config.fields.map((f) => [f.name, f.kind]) : []);

  return ${commitBulkUpdate}({
    model: options.model,
    request: options.request,
    limit: options.limit,
    rules: options.rules,
    reader: prismaBulkReader(prisma, delegate, caseInsensitive),
    unsupported: async () => {
      if (options.provider !== "mysql") return null;
      const rows: { engine: string | null }[] = await prisma.$queryRawUnsafe(
        "SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
        options.table,
      );
      const engine = rows[0]?.engine;
      return engine && engine.toUpperCase() !== "INNODB"
        ? "Bulk Update needs a transactional table, and " + options.table + " uses the " + engine + " storage engine, which can't roll back a failed update"
        : null;
    },
    // A batch of up to the limit's updates can outlast Prisma's 5-second default.
    transaction: async (work, recorded) => {
      const { result, events } = await ${auditedTransactionEvents}(
        prisma,
        options.audit,
        (tx: any) =>
          work({
            tx,
            reader: prismaBulkReader(tx, delegate, caseInsensitive),
            // The mapped table as the database identifies it (in this transaction), to name its triggers.
            table: async () => {
              const { provider, table } = options;
              if (provider === "postgresql") return ${bulkTableIdentity}(provider, table, await tx.$queryRawUnsafe(${BULK_TABLE_IDENTITY_SQL}.postgresql, table));
              if (provider === "mysql") return ${bulkTableIdentity}(provider, table, await tx.$queryRawUnsafe(${BULK_TABLE_IDENTITY_SQL}.mysql));
              return ${bulkTableIdentity}(provider, table, []);
            },
            update: async (id, values, guard) => {
              const held = Object.fromEntries(Object.keys(values).map((field) => [field, guard.row[field]]));
              const data = Object.fromEntries(Object.entries(values).map(([field, value]) => [field, prismaValue(kinds.get(field) ?? "", value)]));
              const where = prismaBulkWhere({ ids: [id], filter: guard.where.filter }, caseInsensitive);
              const result = await tx[delegate].updateMany({ where: { AND: [where, held] }, data });
              return result.count === 1;
            },
          }),
        { maxWait: 10_000, timeout: 60_000 },
      );
      recorded?.(events);
      return result;
    },
    describeError: ${describePrismaError},
  });
}
`;

export default writePrismaBulkUpdate;
