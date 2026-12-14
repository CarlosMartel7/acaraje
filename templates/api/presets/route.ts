import { code, imp } from "ts-poet";

const NextRequest = imp("t:NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const listPresets = imp("listPresets@@/lib/presets/store");
const createPreset = imp("createPreset@@/lib/presets/store");
const presetErrorReply = imp("presetErrorReply@@/lib/presets/store");

// GET /api/presets?source=<key>: one table's shared presets, or why presets are unavailable (still a
// 200, so the table can say so and keep working). POST /api/presets { source, name, settings }:
// saves a new preset. Both need a signed-in session. Mirrors server/trpc/routers/presets.ts.
const writePresetsRoute = () => code`
function failure(err: unknown, fallback: string) {
  const reply = ${presetErrorReply}(err, fallback);
  return ${NextResponse}.json(reply.body, { status: reply.status });
}

export async function GET(req: ${NextRequest}) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  try {
    return ${NextResponse}.json(await ${listPresets}(new URL(req.url).searchParams.get("source")));
  } catch (err) {
    return failure(err, "Failed to read the presets");
  }
}

export async function POST(req: ${NextRequest}) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return ${NextResponse}.json({ error: "Expected a JSON object", code: "invalid-request" }, { status: 400 });
  try {
    return ${NextResponse}.json(await ${createPreset}(body), { status: 201 });
  } catch (err) {
    return failure(err, "Failed to save the preset");
  }
}
`;

export default writePresetsRoute;
