import { code, imp } from "ts-poet";

const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const auditQuery = imp("auditQuery@@/lib/audit/database");
const auditListInput = imp("auditListInput@@/lib/audit/queries");
const auditEventInput = imp("auditEventInput@@/lib/audit/queries");
const listAuditEvents = imp("listAuditEvents@@/lib/audit/queries");
const readAuditEventDetail = imp("readAuditEventDetail@@/lib/audit/queries");
const recordHistoryInput = imp("recordHistoryInput@@/lib/audit/queries");
const lookUpRecordHistory = imp("lookUpRecordHistory@@/lib/audit/record-history");

// Both routes are read-only (GET), behind the panel session, and keep the driver's message (which
// can carry hosts, credentials or row values) in the server log. The tRPC counterpart is
// server/trpc/routers/audit.ts: keep them in step.

const invalid = code`
function invalidRequest(issues: { path: PropertyKey[]; message: string }[]) {
  const detail = issues.map((issue) => (issue.path.length ? issue.path.join(".") + ": " : "") + issue.message).join("; ");
  return ${NextResponse}.json({ error: "Invalid audit log request: " + detail }, { status: 400 });
}
`;

/** app/api/audit/route.ts: the newest-first list of audit events, filtered and paged. */
export const writeAuditListRoute = () => code`
${invalid}

export async function GET(req: Request) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;

  const input = ${auditListInput}.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!input.success) return invalidRequest(input.error.issues);
  try {
    return ${NextResponse}.json(await ${listAuditEvents}(${auditQuery}, input.data));
  } catch (err) {
    console.error("Failed to read the audit log", err);
    return ${NextResponse}.json({ error: "Failed to read the audit log" }, { status: 500 });
  }
}
`;

/** app/api/audit/[id]/route.ts: one audit event, with a page of its records (?offset=&limit=). */
export const writeAuditEventRoute = () => code`
${invalid}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;

  const { id } = await params;
  const input = ${auditEventInput}.safeParse({ ...Object.fromEntries(new URL(req.url).searchParams), id });
  if (!input.success) return invalidRequest(input.error.issues);
  try {
    const result = await ${readAuditEventDetail}(${auditQuery}, input.data);
    if (result.setup.state === "ready" && !result.event) return ${NextResponse}.json({ error: "Audit event not found" }, { status: 404 });
    return ${NextResponse}.json(result);
  } catch (err) {
    console.error("Failed to read the audit event", err);
    return ${NextResponse}.json({ error: "Failed to read the audit event" }, { status: 500 });
  }
}
`;

/**
 * app/api/audit/history/route.ts: one record's history (?model=&id=&cursor=), the events that
 * store its key, projected to it on the server.
 */
export const writeRecordHistoryRoute = () => code`
${invalid}

export async function GET(req: Request) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;

  const input = ${recordHistoryInput}.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!input.success) return invalidRequest(input.error.issues);
  try {
    const lookup = await ${lookUpRecordHistory}(${auditQuery}, input.data);
    if (!lookup.ok) return ${NextResponse}.json({ error: lookup.error }, { status: lookup.status });
    return ${NextResponse}.json(lookup.result);
  } catch (err) {
    console.error("Failed to read the record's history", err);
    return ${NextResponse}.json({ error: "Failed to read the record's history" }, { status: 500 });
  }
}
`;
