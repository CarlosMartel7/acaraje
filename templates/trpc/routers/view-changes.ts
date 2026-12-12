import { code, imp } from "ts-poet";

const router = imp("router@@/server/trpc/init");
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init");
const TRPCError = imp("TRPCError@@trpc/server");
const z = imp("z@zod");
const viewProposalRequestSchema = imp("viewProposalRequestSchema@@/lib/views/proposal-store");
const prepareViewProposal = imp("prepareViewProposal@@/lib/views/proposal-store");
const viewDefinition = imp("viewDefinition@@/lib/views/proposal-store");

// The local SQL manager of Database Views. Mirrors templates/api/views/definition/route.ts and
// templates/api/views/proposal/route.ts — keep them in sync. protectedProcedure checks the session on
// every call; both procedures also refuse outside a panel started with next dev
// (lib/views/proposal-store.ts). Nothing here runs the draft SQL.
export const writeViewChangesRouter = () => code`
const ERROR_CODES = { 400: "BAD_REQUEST", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT", 500: "INTERNAL_SERVER_ERROR" } as const;

export const viewChangesRouter = ${router}({
  definition: ${protectedProcedure}
    .input(${z}.object({ id: ${z}.string().min(1) }))
    .query(({ input }): Views.Definition => {
      const outcome = ${viewDefinition}(input.id);
      if (!outcome.ok) throw new ${TRPCError}({ code: ERROR_CODES[outcome.status], message: outcome.error });
      return outcome.definition;
    }),
  propose: ${protectedProcedure}
    .input(${viewProposalRequestSchema})
    .mutation(({ input }): Views.ProposalReview => {
      const outcome = ${prepareViewProposal}(input);
      if (!outcome.ok) throw new ${TRPCError}({ code: ERROR_CODES[outcome.status], message: outcome.errors.join(" ") });
      return outcome.review;
    }),
});
`;

export default writeViewChangesRouter;
