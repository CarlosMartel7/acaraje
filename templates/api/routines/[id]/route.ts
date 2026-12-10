import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server")
const routineDetail = imp("routineDetail@@/lib/routines")

// GET /api/routines/:id: one routine with its definition. proxy.ts requires a session.
const writeRoutineDetailRoute = () => code`
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const detail = ${routineDetail}(decodeURIComponent(id));
    if (!detail) return ${NextResponse}.json({ error: "Routine not found" }, { status: 404 });
    return ${NextResponse}.json(detail);
  } catch (err) {
    return ${NextResponse}.json({ error: "Failed to read the routine", details: String(err) }, { status: 500 });
  }
}
`

export default writeRoutineDetailRoute
