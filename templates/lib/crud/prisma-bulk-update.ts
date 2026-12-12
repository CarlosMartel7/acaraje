import { code, imp } from "ts-poet";

const previewBulkUpdate = imp("previewBulkUpdate@@/lib/crud/bulk-records");
const BulkPreviewResult = imp("t:BulkPreviewResult@@/lib/crud/bulk-records");
const BulkReader = imp("t:BulkReader@@/lib/crud/bulk-records");
const BulkWhere = imp("t:BulkWhere@@/lib/crud/bulk-records");
const buildPrismaWhere = imp("buildPrismaWhere@@/lib/crud/prisma-filters");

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
    read: (where, columns) =>
      client[delegate].findMany({
        where: prismaBulkWhere(where, caseInsensitive),
        select: Object.fromEntries(columns.map((column) => [column, true])),
        orderBy: { id: "asc" },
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
  });
}
`;

export default writePrismaBulkUpdate;
