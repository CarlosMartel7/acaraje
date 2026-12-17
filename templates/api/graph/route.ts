import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const graphConnection = imp("graphConnection@@/lib/graph/contract");
const connectGraph = imp("connectGraph@@/lib/graph/read");
const graphRequest = imp("graphRequest@@/lib/graph/contract");
const GraphRequestError = imp("GraphRequestError@@/lib/graph/contract");
const readGraph = imp("readGraph@@/lib/graph/read");

export default function writeGraphRoute() {
  return code`
export async function POST(request: Request) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  const input = ${graphConnection}.safeParse(await request.json().catch(() => null));
  if (!input.success) return ${NextResponse}.json({ error: "Invalid connection" }, { status: 400 });
  try {
    return ${NextResponse}.json(await ${connectGraph}(input.data));
  } catch (error) {
    if (error instanceof ${GraphRequestError}) return ${NextResponse}.json({ error: error.message }, { status: error.status });
    return ${NextResponse}.json({ error: "Could not save the link." }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  const params = new URL(request.url).searchParams;
  const input = ${graphRequest}.safeParse(Object.fromEntries(params));
  if (!input.success) return ${NextResponse}.json({ error: "Invalid graph request" }, { status: 400 });
  try {
    return ${NextResponse}.json(await ${readGraph}(input.data));
  } catch (error) {
    if (error instanceof ${GraphRequestError}) return ${NextResponse}.json({ error: error.message }, { status: error.status });
    return ${NextResponse}.json({ error: "The graph could not be loaded. Check the database and verify the graph configuration." }, { status: 500 });
  }
}
`;
}
