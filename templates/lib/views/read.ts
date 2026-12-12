import { code, imp } from "ts-poet";

const sql = imp("sql@kysely");
const RawBuilder = imp("t:RawBuilder@kysely");
const resolveListQuery = imp("resolveListQuery@@/lib/crud/resolve-filters");
const buildKyselyWhere = imp("buildKyselyWhere@@/lib/crud/kysely-filters");
const applyKyselyOrder = imp("applyKyselyOrder@@/lib/crud/kysely-filters");
const VIEW_DIALECT = imp("VIEW_DIALECT@@/lib/views/database");
const viewQueryBuilder = imp("viewQueryBuilder@@/lib/views/database");
const runViewQuery = imp("runViewQuery@@/lib/views/database");
const findView = imp("findView@@/lib/views/catalog");
const viewFilterSchema = imp("viewFilterSchema@@/lib/views/filters");
const viewOrdering = imp("viewOrdering@@/lib/views/filters");
const localPanel = imp("localPanel@@/lib/views/exposure");

/**
 * lib/views/read.ts: one page of a view's rows, for the REST route and the tRPC router alike.
 * Read-only in every environment: the only statements it runs are SELECTs. Only the view's verified
 * columns are selected, filtered and sorted, validated by the same rules as model lists.
 *
 * Every read also checks, in the same statements, that the object is still a view: a table (or
 * anything else) created under the view's name since the last synchronization is refused, never read,
 * since it may hold rows the view never exposed.
 *
 * When a read fails, a panel started with next dev checks the catalog to explain why (the view was
 * dropped, its columns changed, or the database can't be reached) and says when to synchronize. A
 * deployed panel never runs those diagnostic queries: it reports the failure and logs it on the server.
 */
export const writeViewRead = () => code`
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export type ViewRowsResult =
  | { ok: true; data: Views.RowsData }
  | { ok: false; status: 400 | 404 | 500; error: string; failure?: Views.Failure };

const SYNCHRONIZE = "Run \`npx acaraje update-schema\` to synchronize the panel's views.";

function label(view: SchemaMetadata.View): string {
  return view.schema === null ? view.name : view.schema + "." + view.name;
}

/** A page number or size from a request: a whole number of at least 1 (and at most \`max\`). */
function wholeNumber(value: unknown, fallback: number, max = Number.MAX_SAFE_INTEGER): number | null {
  if (value === undefined || value === null || value === "") return fallback;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

// Values the drivers return that JSON can't carry as they are.
function jsonValue(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) return "(" + value.byteLength + " bytes)";
  return value;
}

function source(view: SchemaMetadata.View) {
  const name = view.schema === null ? ${sql}.id(view.name) : ${sql}.id(view.schema, view.name);
  return ${sql}\`\${name}\`.as("v");
}

/** True while \`view\` is still installed as a view: part of every read, so nothing else is ever read in its place. */
function stillAView(view: SchemaMetadata.View) {
  return ${sql}<boolean>\`EXISTS (\${installedQuery(view)})\`;
}

// Drivers return EXISTS as a boolean (PostgreSQL) or as 1 and 0 (MySQL, SQLite), some as strings or bigints.
function truthy(value: unknown): boolean {
  return value === true || Number(value) === 1;
}

/** One page of a view's rows, ordered as viewOrdering decides, or why it couldn't be read. */
export async function readViewRows(id: string, request: Views.RowsRequest): Promise<ViewRowsResult> {
  const found = ${findView}(id);
  if (!found) return { ok: false, status: 404, error: "View not found" };

  const page = wholeNumber(request.page, 1);
  const pageSize = wholeNumber(request.pageSize, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (page === null) return { ok: false, status: 400, error: "page must be a whole number of at least 1" };
  if (pageSize === null) return { ok: false, status: 400, error: "pageSize must be a whole number from 1 to " + MAX_PAGE_SIZE };

  const rules = ${viewFilterSchema}(found.summary);
  const query = ${resolveListQuery}(
    { filters: request.filters, sortField: request.sortField ?? "", sortOrder: request.sortOrder ?? "" },
    rules,
    found.summary.id,
  );
  if (!query.ok) return { ok: false, status: 400, error: query.error };
  const config = rules.models[found.summary.id];
  const { orderBy, ordering } = ${viewOrdering}(found.summary, query.orderBy[0] ?? null);
  const search = typeof request.search === "string" ? request.search : "";

  try {
    const applyWhere = (eb: any) =>
      ${buildKyselyWhere}(eb, { table: "v", filter: query.filter, search, searchFields: config.searchFields, dialect: ${VIEW_DIALECT} });
    const rowsQuery = ${applyKyselyOrder}(
      ${viewQueryBuilder}
        .selectFrom(source(found.view))
        .select(found.view.columns.map((column) => ${sql}\`\${${sql}.id(column.name)}\`.as(column.name)))
        .where(applyWhere)
        .where(stillAView(found.view)),
      orderBy,
      config.fieldKinds,
      ${VIEW_DIALECT},
    )
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    // One row whatever matches; \`installed\` says whether the object is still a view at all.
    const countQuery = ${viewQueryBuilder}
      .selectFrom(source(found.view))
      .select((eb) => [eb.fn.countAll<number | string | bigint>().as("count"), stillAView(found.view).as("installed")])
      .where(applyWhere)
      .where(stillAView(found.view));

    const [rows, [counted]] = await Promise.all([
      ${runViewQuery}<Record<string, unknown>>(rowsQuery.compile()),
      ${runViewQuery}<{ count: number | string | bigint; installed: unknown }>(countQuery.compile()),
    ]);
    if (!truthy(counted?.installed)) {
      const message = "The view " + label(found.view) + " is no longer a view in the database. " + SYNCHRONIZE;
      return { ok: false, status: 500, error: message, failure: { kind: "drift", message, synchronize: true } };
    }
    const total = Number(counted.count ?? 0);
    return {
      ok: true,
      data: {
        view: found.summary,
        records: rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, jsonValue(value)]))),
        total,
        page,
        pageSize,
        pageCount: Math.ceil(total / pageSize),
        ordering,
        verifiedAt: found.verifiedAt,
      },
    };
  } catch (error) {
    const failure = await describeFailure(found.view, error);
    return { ok: false, status: 500, error: failure.message, failure };
  }
}

// --- After a failed read ---------------------------------------------------------------------------

// Keeps the connection string, and any user:password in a URL, out of what the panel shows.
function redact(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const url = process.env.DATABASE_URL;
  const withoutUrl = url ? message.split(url).join("[DATABASE_URL]") : message;
  return withoutUrl.replace(/([a-z][a-z0-9+.-]*:\\/\\/)[^\\s/@]*@/gi, "$1[redacted]@");
}

/** Whether the view is installed as a view (not a table or anything else of that name): one row when it is. */
function installedQuery(view: SchemaMetadata.View): ${RawBuilder}<{ found: unknown }> {
  switch (${VIEW_DIALECT}) {
    case "postgresql":
      return ${sql}\`SELECT 1 AS found FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'v' AND n.nspname = \${view.schema} AND c.relname = \${view.name}\`;
    case "mysql":
      return ${sql}\`SELECT 1 AS found FROM information_schema.VIEWS WHERE TABLE_SCHEMA = \${view.schema} AND TABLE_NAME = \${view.name}\`;
    case "sqlite":
      return ${sql}\`SELECT 1 AS found FROM sqlite_master WHERE type = 'view' AND name = \${view.name}\`;
  }
}

/** The installed view's output columns, in order. */
function columnsQuery(view: SchemaMetadata.View): ${RawBuilder}<{ column_name: unknown }> {
  switch (${VIEW_DIALECT}) {
    case "postgresql":
      return ${sql}\`SELECT a.attname AS column_name FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class c ON c.oid = a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'v' AND n.nspname = \${view.schema} AND c.relname = \${view.name} AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY a.attnum\`;
    case "mysql":
      return ${sql}\`SELECT COLUMN_NAME AS column_name FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = \${view.schema} AND TABLE_NAME = \${view.name} ORDER BY ORDINAL_POSITION\`;
    case "sqlite":
      return ${sql}\`SELECT name AS column_name FROM pragma_table_info(\${view.name}) ORDER BY cid\`;
  }
}

/** Why a read failed, as the developer (or, deployed, the administrator) is told. Never writes. */
export async function describeFailure(view: SchemaMetadata.View, error: unknown): Promise<Views.Failure> {
  if (!${localPanel}()) {
    console.error("Reading the view " + label(view) + " failed:", error);
    return { kind: "query", message: "The view " + label(view) + " couldn't be read.", synchronize: false };
  }

  const reason = redact(error);
  let installed: boolean;
  try {
    installed = (await ${runViewQuery}(installedQuery(view).compile(${viewQueryBuilder}))).length > 0;
  } catch (catalogError) {
    return {
      kind: "connection",
      message:
        "The view " + label(view) + " couldn't be read (" + reason + "), and the database didn't answer a catalog check either (" +
        redact(catalogError) + "). Check that the database is running and that DATABASE_URL points to it.",
      synchronize: false,
    };
  }
  if (!installed) {
    return { kind: "drift", message: "The view " + label(view) + " is no longer in the database. " + SYNCHRONIZE, synchronize: true };
  }

  let columns: string[];
  try {
    columns = (await ${runViewQuery}(columnsQuery(view).compile(${viewQueryBuilder}))).map((row) => String(row.column_name));
  } catch (columnsError) {
    // SQLite, for one, fails here when a table the view reads was dropped.
    return { kind: "query", message: "The view " + label(view) + " is in the database but can't be read: " + redact(columnsError), synchronize: false };
  }
  if (columns.join("\\u0000") !== view.columns.map((column) => column.name).join("\\u0000")) {
    return {
      kind: "drift",
      message:
        "The columns of " + label(view) + " changed since the panel last synchronized (now: " + (columns.join(", ") || "none") + "). " + SYNCHRONIZE,
      synchronize: true,
    };
  }
  return { kind: "query", message: "Reading the view " + label(view) + " failed: " + reason, synchronize: false };
}
`;

export default writeViewRead;
