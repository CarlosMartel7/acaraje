import { code, imp } from "ts-poet";

const buildPrismaListArgs = imp("buildPrismaListArgs@@/lib/crud/prisma-filters");
const ResolvedExport = imp("t:ResolvedExport@@/lib/export/request");
const ExportSelection = imp("t:ExportSelection@@/lib/export/request");
const rowLimitError = imp("rowLimitError@@/lib/export/request");

// Written to lib/export/prisma-rows.ts for orm "prisma": counts and selects an export's rows through
// the shared Prisma filter adapter, so they are exactly the rows the list endpoint pages through.
const writePrismaExportRows = () => code`
/** The part of a Prisma model delegate an export uses. */
export interface PrismaExportDelegate {
  count(args: { where: any }): Promise<number>;
  findMany(args: { where: any; orderBy?: any; take: number; select: Record<string, true> }): Promise<Record<string, unknown>[]>;
}

function listArgs(request: ${ResolvedExport}, caseInsensitive: boolean) {
  return ${buildPrismaListArgs}({
    filter: request.filter,
    orderBy: request.orderBy,
    search: request.search,
    searchFields: request.searchFields,
    caseInsensitive,
  });
}

/** How many rows match the export's filters and search. */
export function countPrismaExportRows(delegate: PrismaExportDelegate, request: ${ResolvedExport}, caseInsensitive: boolean): Promise<number> {
  return delegate.count({ where: listArgs(request, caseInsensitive).where });
}

/**
 * Every matching row, in the list's order, holding only the requested columns. Refused when more
 * than 'limit' rows match: counted first so nothing is read, and checked again on the rows read
 * (one past the limit) in case rows were added in between. Never truncates.
 */
export async function selectPrismaExportRows(
  delegate: PrismaExportDelegate,
  request: ${ResolvedExport},
  options: { limit: number; caseInsensitive: boolean },
): Promise<${ExportSelection}> {
  const { where, orderBy } = listArgs(request, options.caseInsensitive);
  const matching = await delegate.count({ where });
  if (matching > options.limit) throw ${rowLimitError}(matching, options.limit);

  const select: Record<string, true> = {};
  for (const column of request.columns) select[column.key] = true;
  const rows = await delegate.findMany({ where, ...(orderBy ? { orderBy } : {}), take: options.limit + 1, select });
  if (rows.length > options.limit) throw ${rowLimitError}(rows.length, options.limit);

  return { columns: request.columns, rows };
}
`;

export default writePrismaExportRows;
