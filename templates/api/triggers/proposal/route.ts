import { code, imp } from "ts-poet";

const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const proposalRequestSchema = imp("proposalRequestSchema@@/lib/triggers/proposal-store");
const prepareTriggerProposal = imp("prepareTriggerProposal@@/lib/triggers/proposal-store");
const triggerChangesAllowed = imp("triggerChangesAllowed@@/lib/triggers/read");

// POST /api/triggers/proposal — reviews a trigger change and, with save: true, writes it for the
// CLI. Signed-in administrators only, and only on a server in local development: a deployed panel
// answers 403 before reading the body. Mirrors triggers.propose in templates/trpc/routers/triggers.ts.
export const writeTriggerProposalRoute = () => code`
export async function POST(request: ${NextRequest}) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  if (!${triggerChangesAllowed}()) {
    return ${NextResponse}.json({ error: "Trigger changes can only be prepared in local development (next dev)." }, { status: 403 });
  }

  const parsed = ${proposalRequestSchema}.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return ${NextResponse}.json({ error: "Invalid trigger change request" }, { status: 400 });

  try {
    const outcome = await ${prepareTriggerProposal}(parsed.data);
    if (!outcome.ok) return ${NextResponse}.json({ error: outcome.errors.join(" "), errors: outcome.errors }, { status: outcome.status });
    return ${NextResponse}.json(outcome.review);
  } catch {
    console.error("Failed to prepare the trigger change.");
    return ${NextResponse}.json({ error: "Failed to prepare the trigger change" }, { status: 500 });
  }
}
`;

export default writeTriggerProposalRoute;
