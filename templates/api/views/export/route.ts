import { code, imp } from "ts-poet";

const NextRequest = imp("t:NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const readExportRowLimit = imp("readExportRowLimit@@/lib/export/request");
const readExportByteLimit = imp("readExportByteLimit@@/lib/export/budget");
const ExportError = imp("ExportError@@/lib/export/request");
const ExportErrorCode = imp("t:ExportErrorCode@@/lib/export/request");
const serializeCsv = imp("serializeCsv@@/lib/export/csv");
const serializeJson = imp("serializeJson@@/lib/export/json");
const serializeXlsx = imp("serializeXlsx@@/lib/export/xlsx");
const resolveViewExport = imp("resolveViewExport@@/lib/views/export");
const countViewExportRows = imp("countViewExportRows@@/lib/views/export");
const selectViewExportRows = imp("selectViewExportRows@@/lib/views/export");
const ViewDriftError = imp("ViewDriftError@@/lib/views/export");

/**
 * Written to app/api/views/export/route.ts, whichever API layer the panel uses (a file download is
 * a plain HTTP response): POST /api/views/export?view=<id> exports a view's rows as CSV, JSON or XLSX,
 * with the same body and answers as /api/export/[model] (see lib/export/request.ts). Read-only: it
 * runs SELECTs only. A view whose page was removed from the panel is not found.
 */
export const writeViewExportRoute = () => code`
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

export async function POST(req: ${NextRequest}) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  const id = new URL(req.url).searchParams.get("view");
  if (!id) return ${NextResponse}.json({ error: "Expected ?view=<view id>", code: "invalid-request" }, { status: 400 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return ${NextResponse}.json({ error: "Invalid export request: expected a JSON body", code: "invalid-request" }, { status: 400 });
  }

  try {
    const limit = ${readExportRowLimit}(process.env.ACARAJE_EXPORT_MAX_ROWS);
    const maxBytes = ${readExportByteLimit}(process.env.ACARAJE_EXPORT_MAX_BYTES);
    const resolution = ${resolveViewExport}(id, body);
    if (!resolution.ok) return ${NextResponse}.json({ error: resolution.error, code: "invalid-request" }, { status: resolution.status });
    const { view, summary, request } = resolution;

    if (request.preview) {
      return ${NextResponse}.json({ matching: await ${countViewExportRows}(view, request), limit });
    }

    const selection = await ${selectViewExportRows}(view, summary, request, { limit, maxBytes });
    const options = { uuidSuffix: request.uuidSuffix, maxBytes };
    const file =
      request.format === "csv"
        ? ${serializeCsv}(selection, options)
        : request.format === "json"
          ? ${serializeJson}(selection, options)
          : ${serializeXlsx}(selection, { ...options, sheetName: view.name });

    // A view name can hold anything a header can't.
    const filename = view.name.replace(/[^A-Za-z0-9_.-]/g, "_") + "-" + new Date().toISOString().slice(0, 10) + "." + request.format;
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
    if (err instanceof ${ExportError}) {
      return ${NextResponse}.json({ error: err.message, code: err.code, details: err.details }, { status: STATUS[err.code] });
    }
    if (err instanceof ${ViewDriftError}) return ${NextResponse}.json({ error: err.message, code: "failed" }, { status: 409 });
    // Driver errors can carry connection strings, hosts or SQL: logged here, never sent to the browser.
    console.error("View export failed:", err);
    return ${NextResponse}.json({ error: "Export failed. Try again, or check the server logs.", code: "failed" }, { status: 500 });
  }
}
`;

export default writeViewExportRoute;
