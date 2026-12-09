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

/**
 * server/trpc/routers/audit.ts: Audit Logs' read-only queries, behind the panel session. Mirrors
 * app/api/audit/** (templates/api/audit/routes.ts): keep both in step.
 */
export const writeAuditRouter = () => code`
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
});
`;

export default writeAuditRouter;
