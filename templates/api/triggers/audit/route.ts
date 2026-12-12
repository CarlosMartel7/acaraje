import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const auditCaptureState = imp("auditCaptureState@@/lib/triggers/proposal-store");

// GET /api/triggers/audit — each table's installed audit capture, read from the last verified
// catalog, and whether the AuditLogs table is set up (a read-only check of the database). Signed-in
// administrators only; a deployed panel may inspect, and reports that changes aren't allowed.
// Mirrors triggers.audit in templates/trpc/routers/triggers.ts.
export const writeTriggerAuditRoute = () => code`
export async function GET() {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;
  return ${NextResponse}.json(await ${auditCaptureState}());
}
`;

export default writeTriggerAuditRoute;
