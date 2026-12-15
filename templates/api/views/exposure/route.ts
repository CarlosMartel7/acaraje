import { code, imp } from "ts-poet";

const NextRequest = imp("t:NextRequest@next/server")
const NextResponse = imp("NextResponse@next/server")
const z = imp("z@zod")
const changeViewExposure = imp("changeViewExposure@@/lib/views/manage")

// POST /api/views/exposure { id, exposed }: removes a view's page from the panel, or restores it.
// Changes acaraje.views.json only, never the database, and only in a panel started with next dev
// (lib/views/exposure.ts refuses otherwise). proxy.ts requires a session.
const writeViewExposureRoute = () => code`
const bodySchema = ${z}.object({ id: ${z}.string().min(1), exposed: ${z}.boolean() });

export async function POST(req: ${NextRequest}) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return ${NextResponse}.json({ error: "The request body must be JSON" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return ${NextResponse}.json({ error: "Expected { id: string, exposed: boolean }" }, { status: 400 });

  const result = ${changeViewExposure}(parsed.data.id, parsed.data.exposed);
  if (!result.ok) return ${NextResponse}.json({ error: result.error }, { status: result.status });
  return ${NextResponse}.json({ removed: result.removed });
}
`

export default writeViewExposureRoute
