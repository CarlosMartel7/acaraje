import { code, imp } from "ts-poet";

const NextRequest = imp("t:NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const presetErrorReply = imp("presetErrorReply@@/lib/presets/store");
const updatePreset = imp("updatePreset@@/lib/presets/store");
const renamePreset = imp("renamePreset@@/lib/presets/store");
const deletePreset = imp("deletePreset@@/lib/presets/store");

// PUT /api/presets/<id> with { name } renames a preset, with { settings } replaces its settings (an
// explicit update); DELETE /api/presets/<id> deletes it. Both need a signed-in session. Mirrors
// server/trpc/routers/presets.ts.
const writePresetRoute = () => code`
type Params = { params: Promise<{ id: string }> };

function failure(err: unknown, fallback: string) {
  const reply = ${presetErrorReply}(err, fallback);
  return ${NextResponse}.json(reply.body, { status: reply.status });
}

export async function PUT(req: ${NextRequest}, { params }: Params) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const hasName = !!body && typeof body === "object" && "name" in body;
  const hasSettings = !!body && typeof body === "object" && "settings" in body;
  if (hasName === hasSettings) {
    return ${NextResponse}.json({ error: "Send either a new name or new settings", code: "invalid-request" }, { status: 400 });
  }
  try {
    return ${NextResponse}.json(hasName ? await ${renamePreset}(id, body.name) : await ${updatePreset}(id, body.settings));
  } catch (err) {
    return failure(err, "Failed to save the preset");
  }
}

export async function DELETE(_req: ${NextRequest}, { params }: Params) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  const { id } = await params;
  try {
    return ${NextResponse}.json(await ${deletePreset}(id));
  } catch (err) {
    return failure(err, "Failed to delete the preset");
  }
}
`;

export default writePresetRoute;
