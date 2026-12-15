import { code, imp } from "ts-poet";

const router = imp("router@@/server/trpc/init");
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init");
const internalError = imp("internalError@@/server/trpc/init");
const TRPCError = imp("TRPCError@@trpc/server");
const auditQuery = imp("auditQuery@@/lib/audit/database");
const auditListInput = imp("auditListInput@@/lib/audit/queries");
const auditEventInput = imp("auditEventInput@@/lib/audit/queries");
const listAuditEvents = imp("listAuditEvents@@/lib/audit/queries");
const readAuditEventDetail = imp("readAuditEventDetail@@/lib/audit/queries");
const recordHistoryInput = imp("recordHistoryInput@@/lib/audit/queries");
const lookUpRecordHistory = imp("lookUpRecordHistory@@/lib/audit/record-history");
const restoreInput = imp("restoreInput@@/lib/audit/restore-plan");
const restoreConfirmInput = imp("restoreConfirmInput@@/lib/audit/restore-plan");
const previewRestore = imp("previewRestore@@/lib/audit/restore");
const restoreEdit = imp("restoreEdit@@/lib/audit/restore");
const panelAuditContext = imp("panelAuditContext@@/lib/audit/actor");

/**
 * server/trpc/routers/audit.ts: Audit Logs' queries and Record History's Revert, behind the panel
 * session. A refused revert's reason (lib/crud/reversals.ts) travels in the error's data. Mirrors
 * app/api/audit/** (templates/api/audit/routes.ts): keep both in step.
 */
export const writeAuditRouter = () => code`
const TRPC_CODES = { 400: "BAD_REQUEST", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT", 422: "UNPROCESSABLE_CONTENT", 503: "SERVICE_UNAVAILABLE" } as const;

function refused(failure: { status: keyof typeof TRPC_CODES; error: string; reason?: string }): never {
  throw new ${TRPCError}({ code: TRPC_CODES[failure.status], message: failure.error, cause: { reason: failure.reason } });
}

export const auditRouter = ${router}({
  list: ${protectedProcedure}.input(${auditListInput}).query(async ({ input }) => {
    try {
      return await ${listAuditEvents}(${auditQuery}, input);
    } catch (err) {
      ${internalError}(err, "Failed to read the audit log");
    }
  }),
  event: ${protectedProcedure}.input(${auditEventInput}).query(async ({ input }) => {
    let result;
    try {
      result = await ${readAuditEventDetail}(${auditQuery}, input);
    } catch (err) {
      ${internalError}(err, "Failed to read the audit event");
    }
    if (result.setup.state === "ready" && !result.event) throw new ${TRPCError}({ code: "NOT_FOUND", message: "Audit event not found" });
    return result;
  }),
  history: ${protectedProcedure}.input(${recordHistoryInput}).query(async ({ input }) => {
    let lookup;
    try {
      lookup = await ${lookUpRecordHistory}(${auditQuery}, input);
    } catch (err) {
      ${internalError}(err, "Failed to read the record's history");
    }
    if (!lookup.ok) throw new ${TRPCError}({ code: lookup.status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message: lookup.error });
    return lookup.result;
  }),
  restorePreview: ${protectedProcedure}.input(${restoreInput}).query(async ({ input }) => {
    let preview;
    try {
      preview = await ${previewRestore}(${auditQuery}, input);
    } catch (err) {
      ${internalError}(err, "Failed to review the edit");
    }
    if (!preview.ok) refused(preview);
    return preview.result;
  }),
  restore: ${protectedProcedure}.input(${restoreConfirmInput}).mutation(async ({ input }) => {
    let restored;
    try {
      const { actor } = await ${panelAuditContext}("Restore");
      restored = await ${restoreEdit}(${auditQuery}, input, actor);
    } catch (err) {
      ${internalError}(err, "Failed to revert the edit");
    }
    if (!restored.ok) refused(restored);
    return restored.result;
  }),
});
`;

export default writeAuditRouter;
