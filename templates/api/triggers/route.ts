import { code, imp } from "ts-poet";

const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const isTriggerScope = imp("isTriggerScope@@/lib/triggers/read");
const triggerList = imp("triggerList@@/lib/triggers/read");

// GET /api/triggers?scope=general|audit — the installed triggers one page lists, without their SQL.
// The session is checked here as well as in proxy.ts, so a direct request never gets through
// without one. Mirrors templates/trpc/routers/triggers.ts.
export const writeTriggersRoute = () => code`
export async function GET(request: ${NextRequest}) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;

  const scope = new URL(request.url).searchParams.get("scope") ?? "general";
  if (!${isTriggerScope}(scope)) {
    return ${NextResponse}.json({ error: 'scope must be "general" or "audit"' }, { status: 400 });
  }
  return ${NextResponse}.json(${triggerList}(scope));
}
`;

export default writeTriggersRoute;
