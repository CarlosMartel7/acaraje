import { code, imp } from "ts-poet";

const Kysely = imp("t:Kysely@kysely");
const buildKyselyWhere = imp("buildKyselyWhere@@/lib/crud/kysely-filters");
const applyKyselyOrder = imp("applyKyselyOrder@@/lib/crud/kysely-filters");
const SqlDialect = imp("t:SqlDialect@@/lib/crud/kysely-filters");
const FieldKindMap = imp("t:FieldKindMap@@/lib/crud/resolve-filters");
const ResolvedExport = imp("t:ResolvedExport@@/lib/export/request");
const ExportSelection = imp("t:ExportSelection@@/lib/export/request");
const rowLimitError = imp("rowLimitError@@/lib/export/request");
const ExportColumn = imp("t:ExportColumn@@/lib/export/columns");

// Written to lib/export/kysely-rows.ts for orm "pure-sql": counts and selects an export's rows
// through the shared Kysely filter adapter, so they are exactly the rows the list endpoint pages
// through. In pure-SQL panels a model's name is its table's name.
const writeKyselyExportRows = () => code`
export interface KyselyExportTarget {
  db: ${Kysely}<any>;
  dialect: ${SqlDialect};
  /** The model's filterable fields, which the order needs to compare values by kind. */
  fieldKinds: ${FieldKindMap};
}

function whereOf(request: ${ResolvedExport}, dialect: ${SqlDialect}) {
  return (eb: any) =>
    ${buildKyselyWhere}(eb, {
      table: request.model,
      filter: request.filter,
      search: request.search,
      searchFields: request.searchFields,
      dialect,
    });
}

/**
 * SQLite keeps JSON as text and returns it undecoded, unlike pg and mysql2: decodes the text of
 * JSON-typed columns once, here, so the serializers get decoded JSON from every client. Text that
 * isn't valid JSON is kept as it is.
 */
function decodeSqliteJson(rows: Record<string, unknown>[], columns: ${ExportColumn}[]): void {
  const jsonKeys = columns.filter((column) => column.type === "json").map((column) => column.key);
  if (jsonKeys.length === 0) return;
  for (const row of rows) {
    for (const key of jsonKeys) {
      const value = row[key];
      if (typeof value !== "string") continue;
      try {
        row[key] = JSON.parse(value);
      } catch {
        // Not JSON after all: export the stored text.
      }
    }
  }
}

/** How many rows match the export's filters and search. */
export async function countKyselyExportRows(target: KyselyExportTarget, request: ${ResolvedExport}): Promise<number> {
  const result = await target.db
    .selectFrom(request.model)
    .select((eb) => eb.fn.countAll<number | string | bigint>().as("count"))
    .where(whereOf(request, target.dialect))
    .executeTakeFirst();
  return Number(result?.count ?? 0);
}

/**
 * Every matching row, in the list's order, holding only the requested columns. Refused when more
 * than 'limit' rows match: counted first so nothing is read, and checked again on the rows read
 * (one past the limit) in case rows were added in between. Never truncates.
 */
export async function selectKyselyExportRows(
  target: KyselyExportTarget,
  request: ${ResolvedExport},
  options: { limit: number },
): Promise<${ExportSelection}> {
  const matching = await countKyselyExportRows(target, request);
  if (matching > options.limit) throw ${rowLimitError}(matching, options.limit);

  const query = ${applyKyselyOrder}(
    target.db
      .selectFrom(request.model)
      .select(request.columns.map((column) => column.key))
      .where(whereOf(request, target.dialect)),
    request.orderBy,
    target.fieldKinds,
    target.dialect,
  ).limit(options.limit + 1);
  const rows = (await query.execute()) as Record<string, unknown>[];
  if (rows.length > options.limit) throw ${rowLimitError}(rows.length, options.limit);
  if (target.dialect === "sqlite") decodeSqliteJson(rows, request.columns);

  return { columns: request.columns, rows };
}
`;

export default writeKyselyExportRows;
