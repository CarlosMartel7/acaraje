import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server")
const viewList = imp("viewList@@/lib/views/catalog")

// GET /api/views: every verified view with its columns, without definitions. proxy.ts requires a session.
const writeViewsRoute = () => code`
export async function GET() {
  try {
    return ${NextResponse}.json(${viewList}());
  } catch (err) {
    console.error("Failed to read views:", err);
    return ${NextResponse}.json({ error: "Failed to read views" }, { status: 500 });
  }
}
`

export default writeViewsRoute
