import { code, imp } from "ts-poet";

const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const triggerDetail = imp("triggerDetail@@/lib/triggers/read");

// GET /api/triggers/detail?id=... — one trigger with its SQL definition (and, on PostgreSQL, its
// function), for a signed-in administrator only. Mirrors templates/trpc/routers/triggers.ts.
export const writeTriggerDetailRoute = () => code`
export async function GET(request: ${NextRequest}) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return ${NextResponse}.json({ error: "id is required" }, { status: 400 });
  const trigger = ${triggerDetail}(id);
  if (!trigger) {
    return ${NextResponse}.json({ error: "No installed trigger has this id in the last verified catalog" }, { status: 404 });
  }
  return ${NextResponse}.json(trigger);
}
`;

export default writeTriggerDetailRoute;
