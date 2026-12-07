import { code, imp, type Code } from "ts-poet";

const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const filterSchema = imp("filterSchema@@/lib/crud/filter-schema");
const exportSchema = imp("exportSchema@@/lib/export/export-schema");
const resolveExportRequest = imp("resolveExportRequest@@/lib/export/request");
const readExportRowLimit = imp("readExportRowLimit@@/lib/export/request");
const readExportByteLimit = imp("readExportByteLimit@@/lib/export/budget");
const ExportError = imp("ExportError@@/lib/export/request");
const ExportErrorCode = imp("t:ExportErrorCode@@/lib/export/request");
const ResolvedExport = imp("t:ResolvedExport@@/lib/export/request");
const ExportSelection = imp("t:ExportSelection@@/lib/export/request");
const serializeCsv = imp("serializeCsv@@/lib/export/csv");
const serializeJson = imp("serializeJson@@/lib/export/json");
const serializeXlsx = imp("serializeXlsx@@/lib/export/xlsx");
const prismaClient = imp("prisma@@/lib/prisma");
const countPrismaExportRows = imp("countPrismaExportRows@@/lib/export/prisma-rows");
const selectPrismaExportRows = imp("selectPrismaExportRows@@/lib/export/prisma-rows");
const PrismaExportClient = imp("t:PrismaExportClient@@/lib/export/prisma-rows");
const prismaDelegateFor = imp("prismaDelegateFor@@/lib/export/prisma-rows");
const dbClient = imp("db@@/lib/db");
const countKyselyExportRows = imp("countKyselyExportRows@@/lib/export/kysely-rows");
const selectKyselyExportRows = imp("selectKyselyExportRows@@/lib/export/kysely-rows");
const KyselyExportTarget = imp("t:KyselyExportTarget@@/lib/export/kysely-rows");

export type SqlDialect = "postgresql" | "mysql" | "sqlite";

/** How the route counts and reads rows, per ORM: Prisma delegates or Kysely on the model's table. */
function dataAccess(orm: "prisma" | "pure-sql", provider: string): Code {
  if (orm === "prisma") {
    // Prisma's `mode: "insensitive"` is supported on PostgreSQL/MongoDB but not in sqlite.
    const caseInsensitive = provider !== "sqlite";
    // The read's snapshot: Prisma offers only Serializable on SQLite.
    const isolationLevel = provider === "sqlite" ? "Serializable" : "RepeatableRead";
    return code`
const CASE_INSENSITIVE = ${caseInsensitive};
const ISOLATION_LEVEL = ${JSON.stringify(isolationLevel)};

function countRows(request: ${ResolvedExport}): Promise<number> {
  return ${countPrismaExportRows}(${prismaDelegateFor}(${prismaClient}, request.model), request, CASE_INSENSITIVE);
}

function selectRows(request: ${ResolvedExport}, limit: number, maxBytes: number): Promise<${ExportSelection}> {
  return ${selectPrismaExportRows}(${prismaClient} as unknown as ${PrismaExportClient}, request, {
    limit,
    maxBytes,
    caseInsensitive: CASE_INSENSITIVE,
    isolationLevel: ISOLATION_LEVEL,
  });
}
`;
  }
  return code`
function targetFor(request: ${ResolvedExport}): ${KyselyExportTarget} {
  return { db: ${dbClient}, dialect: ${JSON.stringify(provider as SqlDialect)}, fieldKinds: ${filterSchema}.models[request.model].fieldKinds };
}

function countRows(request: ${ResolvedExport}): Promise<number> {
  return ${countKyselyExportRows}(targetFor(request), request);
}

function selectRows(request: ${ResolvedExport}, limit: number, maxBytes: number): Promise<${ExportSelection}> {
  return ${selectKyselyExportRows}(targetFor(request), request, { limit, maxBytes });
}
`;
}

/**
 * Written to app/api/export/[model]/route.ts, whichever API layer the panel uses: a file download
 * is a plain HTTP response, not a tRPC procedure. One route serves every model, so it never needs
 * regenerating per model; the model is checked against the schema on every request.
 */
export function writeExportRoute(orm: "prisma" | "pure-sql", provider: string) {
  return code`
${dataAccess(orm, provider)}

const STATUS: Record<${ExportErrorCode}, number> = {
  "invalid-request": 400,
  "row-limit": 422,
  "byte-limit": 422,
  "cell-too-large": 422,
  "format-row-limit": 422,
  misconfigured: 500,
};

const CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  json: "application/json; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const;

function errorResponse(err: ${ExportError}) {
  return ${NextResponse}.json({ error: err.message, code: err.code, details: err.details }, { status: STATUS[err.code] });
}

/**
 * Exports a model's records as CSV, JSON or XLSX (see lib/export/request.ts for the body). With
 * "preview": true it only answers { matching, limit }, which the export dialog uses to warn about
 * empty and over-limit results before generating anything. A file is sent only once it is
 * complete; every refusal is a JSON { error, code, details } with a 4xx/5xx status. An unexpected
 * failure is logged on the server and answers a generic message.
 */
export async function POST(req: ${NextRequest}, { params }: { params: Promise<{ model: string }> }) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  const { model } = await params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return ${NextResponse}.json({ error: "Invalid export request: expected a JSON body", code: "invalid-request" }, { status: 400 });
  }

  try {
    const limit = ${readExportRowLimit}(process.env.ACARAJE_EXPORT_MAX_ROWS);
    const maxBytes = ${readExportByteLimit}(process.env.ACARAJE_EXPORT_MAX_BYTES);
    const resolution = ${resolveExportRequest}(body, ${filterSchema}, ${exportSchema}, model);
    if (!resolution.ok) return ${NextResponse}.json({ error: resolution.error, code: "invalid-request" }, { status: 400 });
    const request = resolution.value;

    if (request.preview) {
      return ${NextResponse}.json({ matching: await countRows(request), limit });
    }

    // The row limit doesn't bound size: the values read (as they arrive), then the file generated,
    // must fit the byte budget.
    const selection = await selectRows(request, limit, maxBytes);
    const options = { uuidSuffix: request.uuidSuffix, maxBytes };
    const file =
      request.format === "csv"
        ? ${serializeCsv}(selection, options)
        : request.format === "json"
          ? ${serializeJson}(selection, options)
          : ${serializeXlsx}(selection, { ...options, sheetName: request.model });

    // Model names are identifiers, but a SQL table name could hold anything a header can't.
    const filename = request.model.replace(/[^A-Za-z0-9_.-]/g, "_") + "-" + new Date().toISOString().slice(0, 10) + "." + request.format;
    return new Response(file as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": CONTENT_TYPES[request.format],
        "Content-Disposition": 'attachment; filename="' + filename + '"',
        "Cache-Control": "no-store",
        "X-Export-Row-Count": String(selection.rows.length),
      },
    });
  } catch (err) {
    if (err instanceof ${ExportError}) return errorResponse(err);
    // Driver errors can carry connection strings, hosts or SQL: logged here, never sent to the browser.
    console.error("Export failed:", err);
    return ${NextResponse}.json({ error: "Export failed. Try again, or check the server logs.", code: "failed" }, { status: 500 });
  }
}
`;
}

export default writeExportRoute;
