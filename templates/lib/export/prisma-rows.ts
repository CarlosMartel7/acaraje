import { code, imp } from "ts-poet";

const buildPrismaListArgs = imp("buildPrismaListArgs@@/lib/crud/prisma-filters");
const ResolvedExport = imp("t:ResolvedExport@@/lib/export/request");
const ExportSelection = imp("t:ExportSelection@@/lib/export/request");
const rowLimitError = imp("rowLimitError@@/lib/export/request");
const readExportRows = imp("readExportRows@@/lib/export/read");

// Written to lib/export/prisma-rows.ts for orm "prisma": counts and selects an export's rows through
// the shared Prisma filter adapter, so they are exactly the rows the list endpoint pages through.
const writePrismaExportRows = () => code`
/** The part of a Prisma model delegate an export uses. */
export interface PrismaExportDelegate {
  count(args: { where: any }): Promise<number>;
  findMany(args: { where: any; orderBy?: any; skip: number; take: number; select: Record<string, true> }): Promise<Record<string, unknown>[]>;
}

/** The part of the Prisma client an export uses: interactive transactions. */
export interface PrismaExportClient {
  $transaction<T>(read: (tx: any) => Promise<T>, options: { isolationLevel: string; timeout: number }): Promise<T>;
}

/** Prisma Client names a model's delegate after the model, first letter lower-cased. */
export function prismaDelegateFor(client: unknown, model: string): PrismaExportDelegate {
  return (client as any)[model.charAt(0).toLowerCase() + model.slice(1)];
}

/** How long one export's read transaction may stay open: long enough for a large export. */
export const EXPORT_TRANSACTION_TIMEOUT_MS = 120_000;

function listArgs(request: ${ResolvedExport}, orderBy: ${ResolvedExport}["orderBy"], caseInsensitive: boolean) {
  return ${buildPrismaListArgs}({
    filter: request.filter,
    orderBy,
    search: request.search,
    searchFields: request.searchFields,
    caseInsensitive,
  });
}

/** How many rows match the export's filters and search. */
export function countPrismaExportRows(delegate: PrismaExportDelegate, request: ${ResolvedExport}, caseInsensitive: boolean): Promise<number> {
  return delegate.count({ where: listArgs(request, request.orderBy, caseInsensitive).where });
}

/**
 * Every matching row, in the list's order, holding only the requested columns. One snapshot
 * transaction ('isolationLevel': RepeatableRead, or Serializable on SQLite) counts the rows, refusing
 * more than 'limit' before reading any, then reads them in batches (lib/export/read.ts) in the
 * request's total read order, counting each against 'maxBytes'. Never truncates.
 */
export function selectPrismaExportRows(
  client: PrismaExportClient,
  request: ${ResolvedExport},
  options: { limit: number; maxBytes: number; caseInsensitive: boolean; isolationLevel: string },
): Promise<${ExportSelection}> {
  const { where, orderBy } = listArgs(request, request.readOrder, options.caseInsensitive);
  const select: Record<string, true> = {};
  for (const column of request.columns) select[column.key] = true;

  return client.$transaction(
    async (tx) => {
      const delegate = prismaDelegateFor(tx, request.model);
      const matching = await delegate.count({ where });
      if (matching > options.limit) throw ${rowLimitError}(matching, options.limit);
      const rows = await ${readExportRows}(
        (skip, take) => delegate.findMany({ where, ...(orderBy ? { orderBy } : {}), skip, take, select }),
        request.columns,
        options,
      );
      return { columns: request.columns, rows };
    },
    { isolationLevel: options.isolationLevel, timeout: EXPORT_TRANSACTION_TIMEOUT_MS },
  );
}
`;

export default writePrismaExportRows;
