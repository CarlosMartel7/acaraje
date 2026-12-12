import { code, imp } from "ts-poet";

const z = imp("z@zod");
const TRPCError = imp("TRPCError@@trpc/server");
const router = imp("router@@/server/trpc/init");
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init");
const TRIGGER_SCOPES = imp("TRIGGER_SCOPES@@/lib/triggers/read");
const triggerList = imp("triggerList@@/lib/triggers/read");
const triggerDetail = imp("triggerDetail@@/lib/triggers/read");
const proposalRequestSchema = imp("proposalRequestSchema@@/lib/triggers/proposal-store");
const prepareTriggerProposal = imp("prepareTriggerProposal@@/lib/triggers/proposal-store");
const auditCaptureState = imp("auditCaptureState@@/lib/triggers/proposal-store");

// Mirrors templates/api/triggers/route.ts, templates/api/triggers/detail/route.ts,
// templates/api/triggers/audit/route.ts and templates/api/triggers/proposal/route.ts — keep them in sync. protectedProcedure checks the
// session on every call; propose also refuses outside local development (lib/triggers/proposal-store.ts).
export const writeTriggersRouter = () => code`
const ERROR_CODES = { 400: "BAD_REQUEST", 403: "FORBIDDEN", 409: "CONFLICT", 500: "INTERNAL_SERVER_ERROR" } as const;

export const triggersRouter = ${router}({
  list: ${protectedProcedure}
    .input(${z}.object({ scope: ${z}.enum(${TRIGGER_SCOPES}) }))
    .query(({ input }): Triggers.TriggerList => ${triggerList}(input.scope)),
  detail: ${protectedProcedure}
    .input(${z}.object({ id: ${z}.string().min(1) }))
    .query(({ input }): Triggers.InstalledTrigger => {
      const trigger = ${triggerDetail}(input.id);
      if (!trigger) {
        throw new ${TRPCError}({ code: "NOT_FOUND", message: "No installed trigger has this id in the last verified catalog" });
      }
      return trigger;
    }),
  audit: ${protectedProcedure}.query((): Promise<Triggers.AuditCaptureOverview> => ${auditCaptureState}()),
  propose: ${protectedProcedure}
    .input(${proposalRequestSchema})
    .mutation(async ({ input }): Promise<Triggers.ProposalReview> => {
      const outcome = await ${prepareTriggerProposal}(input);
      if (!outcome.ok) {
        throw new ${TRPCError}({ code: ERROR_CODES[outcome.status], message: outcome.errors.join(" ") });
      }
      return outcome.review;
    }),
});
`;

export default writeTriggersRouter;
