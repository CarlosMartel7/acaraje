import { code, imp } from "ts-poet";

const sql = imp("sql@kysely");
const buildKyselyWhere = imp("buildKyselyWhere@@/lib/crud/kysely-filters");
const applyKyselyOrder = imp("applyKyselyOrder@@/lib/crud/kysely-filters");
const viewExportSource = imp("viewExportSource@@/lib/views/export-source");
const resolveExportRequest = imp("resolveExportRequest@@/lib/export/request");
const rowLimitError = imp("rowLimitError@@/lib/export/request");
const ResolvedExport = imp("t:ResolvedExport@@/lib/export/request");
const ExportSelection = imp("t:ExportSelection@@/lib/export/request");
const ExportByteBudget = imp("ExportByteBudget@@/lib/export/budget");
const valueBytes = imp("valueBytes@@/lib/export/budget");
const VIEW_DIALECT = imp("VIEW_DIALECT@@/lib/views/database");
const viewQueryBuilder = imp("viewQueryBuilder@@/lib/views/database");
const runViewQuery = imp("runViewQuery@@/lib/views/database");
const findView = imp("findView@@/lib/views/catalog");
const viewFilterSchema = imp("viewFilterSchema@@/lib/views/filters");
const viewSource = imp("viewSource@@/lib/views/read");
const stillAView = imp("stillAView@@/lib/views/read");
const isInstalled = imp("isInstalled@@/lib/views/read");
const driftMessage = imp("driftMessage@@/lib/views/read");

/**
 * lib/views/export.ts: Data Export for a view's page, on the server. The view is an ExportSource of
 * its own (lib/views/export-source.ts): its verified output columns, in output order, and no unique
 * key (a view row has none). Requests go
 * through the same validation as model exports (lib/export/request.ts), against the view's own list
 * rules, so an export holds exactly the rows the page pages through: the same search, filters and
 * sort, completed by every other sortable column (lib/views/filters.ts's order), whatever the page
 * size. Only views whose page is shown can be exported (lib/views/catalog.ts's findView).
 *
 * The rows are read in one SELECT, LIMIT the row limit plus one: one statement is one consistent
 * result, which a keyless view can't otherwise guarantee across batches. Every value counts against
 * the byte budget as the rows are taken, and the read also confirms the name is still a view.
 */
export const writeViewExport = () => code`
export type ViewExportResolution =
  | { ok: true; view: SchemaMetadata.View; summary: Views.Summary; request: ${ResolvedExport} }
  | { ok: false; status: 400 | 404; error: string };

/** Validates an export of the view with this id, as lib/export/request.ts validates a model's. */
export function resolveViewExport(id: string, body: unknown): ViewExportResolution {
  const found = ${findView}(id);
  if (!found) return { ok: false, status: 404, error: "View not found" };
  const resolution = ${resolveExportRequest}(body, ${viewFilterSchema}(found.summary), { sources: { [id]: ${viewExportSource}(found.summary) } }, id);
  if (!resolution.ok) return { ok: false, status: 400, error: resolution.error };
  return { ok: true, view: found.view, summary: found.summary, request: resolution.value };
}

function whereOf(request: ${ResolvedExport}) {
  return (eb: any) =>
    ${buildKyselyWhere}(eb, { table: "v", filter: request.filter, search: request.search, searchFields: request.searchFields, dialect: ${VIEW_DIALECT} });
}

/** Why a view export can't be read: the name is no longer a view (synchronize the views). */
export class ViewDriftError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ViewDriftError";
  }
}

/** How many rows the export would hold. */
export async function countViewExportRows(view: SchemaMetadata.View, request: ${ResolvedExport}): Promise<number> {
  const query = ${viewQueryBuilder}
    .selectFrom(${viewSource}(view))
    .select((eb) => [eb.fn.countAll<number | string | bigint>().as("count"), ${stillAView}(view).as("installed")])
    .where(whereOf(request))
    .where(${stillAView}(view));
  const [counted] = await ${runViewQuery}<{ count: number | string | bigint; installed: unknown }>(query.compile());
  if (!${isInstalled}(counted?.installed)) throw new ViewDriftError(${driftMessage}(view));
  return Number(counted.count ?? 0);
}

/**
 * The export's rows, holding only its columns, in its read order. More than \`limit\` rows is
 * refused (row-limit) and values past \`maxBytes\` too (byte-limit); nothing partial is returned.
 */
export async function selectViewExportRows(
  view: SchemaMetadata.View,
  summary: Views.Summary,
  request: ${ResolvedExport},
  { limit, maxBytes }: { limit: number; maxBytes: number },
): Promise<${ExportSelection}> {
  const rules = ${viewFilterSchema}(summary).models[summary.id];
  const query = ${applyKyselyOrder}(
    ${viewQueryBuilder}
      .selectFrom(${viewSource}(view))
      .select(request.columns.map((column) => ${sql}\`\${${sql}.id(column.key)}\`.as(column.key)))
      .where(whereOf(request))
      .where(${stillAView}(view)),
    request.readOrder,
    rules.fieldKinds,
    ${VIEW_DIALECT},
  ).limit(limit + 1);
  const rows = await ${runViewQuery}<Record<string, unknown>>(query.compile());
  // A row is only returned while the name is still a view (stillAView is part of the WHERE).
  if (rows.length === 0) {
    // No row says nothing about the view: confirm it is still one before exporting an empty file.
    await countViewExportRows(view, { ...request, filter: null, search: "" });
    return { columns: request.columns, rows: [] };
  }
  if (rows.length > limit) throw ${rowLimitError}(rows.length, limit);
  const budget = new ${ExportByteBudget}(maxBytes);
  for (const row of rows) {
    let bytes = 0;
    for (const column of request.columns) bytes += ${valueBytes}(row[column.key]);
    budget.spend(bytes);
  }
  return { columns: request.columns, rows };
}
`;

export default writeViewExport;
