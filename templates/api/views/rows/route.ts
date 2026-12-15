import { code, imp } from "ts-poet";

const NextRequest = imp("t:NextRequest@next/server")
const NextResponse = imp("NextResponse@next/server")
const parseFiltersParam = imp("parseFiltersParam@@/lib/crud/resolve-filters")
const readViewRows = imp("readViewRows@@/lib/views/read")

// GET /api/views/rows?view=<id>&page=&pageSize=&search=&filters=&sortField=&sortOrder=: one page of a
// view's rows. The id travels as a query parameter, so it is decoded exactly once whatever it holds.
// Read-only: there is no other method. proxy.ts requires a session.
const writeViewRowsRoute = () => code`
export async function GET(req: ${NextRequest}) {
  const { searchParams } = new URL(req.url);
  const filters = ${parseFiltersParam}(searchParams.get("filters") || "");
  if (!filters.ok) return ${NextResponse}.json({ error: filters.error }, { status: 400 });

  try {
    const result = await ${readViewRows}(searchParams.get("view") ?? "", {
      page: searchParams.get("page") ?? undefined,
      pageSize: searchParams.get("pageSize") ?? undefined,
      search: searchParams.get("search") ?? "",
      filters: filters.filters,
      sortField: searchParams.get("sortField") ?? "",
      sortOrder: searchParams.get("sortOrder") ?? "",
    });
    if (!result.ok) return ${NextResponse}.json({ error: result.error, failure: result.failure }, { status: result.status });
    return ${NextResponse}.json(result.data);
  } catch (err) {
    console.error("Failed to read the view:", err);
    return ${NextResponse}.json({ error: "Failed to read the view" }, { status: 500 });
  }
}
`

export default writeViewRowsRoute
