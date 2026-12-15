import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server")
const routineList = imp("routineList@@/lib/routines")

// GET /api/routines: every published routine without its definition. proxy.ts requires a session.
const writeRoutinesRoute = () => code`
export async function GET() {
  try {
    return ${NextResponse}.json(${routineList}());
  } catch (err) {
    return ${NextResponse}.json({ error: "Failed to read routines", details: String(err) }, { status: 500 });
  }
}
`

export default writeRoutinesRoute
