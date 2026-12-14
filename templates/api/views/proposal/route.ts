import { code, imp } from "ts-poet";

const NextRequest = imp("t:NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const viewProposalRequestSchema = imp("viewProposalRequestSchema@@/lib/views/proposal-store");
const prepareViewProposal = imp("prepareViewProposal@@/lib/views/proposal-store");
const localPanel = imp("localPanel@@/lib/views/exposure");

// POST /api/views/proposal: reviews a view definition change and, with save: true, writes it for
// the CLI. Signed-in administrators only, and only in a panel started with next dev: a deployed panel
// answers 403 before reading the body. Draft SQL is never run. Mirrors viewChanges.propose in
// templates/trpc/routers/view-changes.ts.
export const writeViewProposalRoute = () => code`
export async function POST(request: ${NextRequest}) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  if (!${localPanel}()) {
    return ${NextResponse}.json({ error: "View definitions can only be read and changed in a panel started with next dev." }, { status: 403 });
  }

  const parsed = ${viewProposalRequestSchema}.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return ${NextResponse}.json({ error: "Invalid view change request" }, { status: 400 });

  try {
    const outcome = ${prepareViewProposal}(parsed.data);
    if (!outcome.ok) return ${NextResponse}.json({ error: outcome.errors.join(" "), errors: outcome.errors }, { status: outcome.status });
    return ${NextResponse}.json(outcome.review);
  } catch {
    console.error("Failed to prepare the view change.");
    return ${NextResponse}.json({ error: "Failed to prepare the view change" }, { status: 500 });
  }
}
`;

export default writeViewProposalRoute;
