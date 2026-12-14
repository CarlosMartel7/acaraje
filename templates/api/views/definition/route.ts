import { code, imp } from "ts-poet";

const NextRequest = imp("t:NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const viewDefinition = imp("viewDefinition@@/lib/views/proposal-store");

// GET /api/views/definition?id=: the installed definition an edit starts from, and the views that
// read it. Signed-in administrators only, in a panel started with next dev (lib/views/proposal-store.ts
// refuses otherwise), so a deployed panel never sends a view definition. Mirrors
// viewChanges.definition in templates/trpc/routers/view-changes.ts.
export const writeViewDefinitionRoute = () => code`
export async function GET(request: ${NextRequest}) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return ${NextResponse}.json({ error: "Expected ?id=<view id>" }, { status: 400 });
  const outcome = ${viewDefinition}(id);
  if (!outcome.ok) return ${NextResponse}.json({ error: outcome.error }, { status: outcome.status });
  return ${NextResponse}.json(outcome.definition);
}
`;

export default writeViewDefinitionRoute;
