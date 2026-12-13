import { code, imp } from "ts-poet";

const sql = imp("sql@kysely");
const buildKyselyWhere = imp("buildKyselyWhere@@/lib/crud/kysely-filters");
const applyKyselyOrder = imp("applyKyselyOrder@@/lib/crud/kysely-filters");
const readExportRows = imp("readExportRows@@/lib/export/read");
const viewExportSource = imp("viewExportSource@@/lib/views/export-source");
const resolveExportRequest = imp("resolveExportRequest@@/lib/export/request");
const rowLimitError = imp("rowLimitError@@/lib/export/request");
const ResolvedExport = imp("t:ResolvedExport@@/lib/export/request");
const ExportSelection = imp("t:ExportSelection@@/lib/export/request");
const ExportByteBudget = imp("ExportByteBudget@@/lib/export/budget");
const ViewQueryRunner = imp("t:ViewQueryRunner@@/lib/views/database");
const VIEW_DIALECT = imp("VIEW_DIALECT@@/lib/views/database");
const viewQueryBuilder = imp("viewQueryBuilder@@/lib/views/database");
const runViewQuery = imp("runViewQuery@@/lib/views/database");
const withViewExportSnapshot = imp("withViewExportSnapshot@@/lib/views/database");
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
 * The count, database-side byte measurement and bounded row batches run in one snapshot transaction.
 * Oversized field values are refused before the driver loads them into the panel process.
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
export async function countViewExportRows(
  view: SchemaMetadata.View,
  request: ${ResolvedExport},
  run: ${ViewQueryRunner} = ${runViewQuery},
): Promise<number> {
  const query = ${viewQueryBuilder}
    .selectFrom(${viewSource}(view))
    .select((eb) => [eb.fn.countAll<number | string | bigint>().as("count"), ${stillAView}(view).as("installed")])
    .where(whereOf(request))
    .where(${stillAView}(view));
  const [counted] = await run(query.compile()) as { count: number | string | bigint; installed: unknown }[];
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
  return ${withViewExportSnapshot}(async (run) => {
    const matching = await countViewExportRows(view, request, run);
    if (matching > limit) throw ${rowLimitError}(matching, limit);
    if (matching === 0) return { columns: request.columns, rows: [] };

    // Measure values inside the database first. Large over-budget fields never cross the driver
    // boundary; count, measurement, and bounded reads share one transaction snapshot.
    const sizeTerms = request.columns.map((column) => {
      const value = ${sql}.id("v", column.key);
      if (${VIEW_DIALECT} === "sqlite") return ${sql}<number>\`COALESCE(LENGTH(CAST(\${value} AS BLOB)), 0)\`;
      if (${VIEW_DIALECT} === "mysql") return column.type === "bytes"
        ? ${sql}<number>\`COALESCE(OCTET_LENGTH(\${value}), 0)\`
        : ${sql}<number>\`COALESCE(OCTET_LENGTH(CONVERT(CAST(\${value} AS CHAR) USING utf8mb4)), 0)\`;
      return column.type === "bytes"
        ? ${sql}<number>\`COALESCE(OCTET_LENGTH(\${value}), 0)\`
        : ${sql}<number>\`COALESCE(OCTET_LENGTH(CONVERT_TO(CAST(\${value} AS TEXT), 'UTF8')), 0)\`;
    });
    const rowSize = ${sql}<number>\`(\${${sql}.join(sizeTerms, ${sql}\` + \`)})\`;
    const totalSize = ${sql}<number>\`COALESCE(SUM(\${rowSize}), 0)\`.as("__acaraje_bytes");
    const sizesQuery = ${viewQueryBuilder}
      .selectFrom(${viewSource}(view))
      .select(totalSize)
      .where(whereOf(request))
      .where(${stillAView}(view));
    const [sizeResult] = await run(sizesQuery.compile()) as { __acaraje_bytes: number | string | bigint }[];
    const sizeBudget = new ${ExportByteBudget}(maxBytes);
    sizeBudget.spend(Number(sizeResult?.__acaraje_bytes ?? 0));

    const rows = await ${readExportRows}(
      async (offset, size) => {
        const query = ${applyKyselyOrder}(
          ${viewQueryBuilder}
            .selectFrom(${viewSource}(view))
            .select(request.columns.map((column) => ${sql}\`\${${sql}.id(column.key)}\`.as(column.key)))
            .where(whereOf(request))
            .where(${stillAView}(view)),
          request.readOrder,
          rules.fieldKinds,
          ${VIEW_DIALECT},
        ).limit(size).offset(offset);
        return run(query.compile());
      },
      request.columns,
      { limit, maxBytes },
    );
    return { columns: request.columns, rows };
  });
}
`;

export default writeViewExport;
