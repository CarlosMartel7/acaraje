import { code, imp } from "ts-poet";

const z = imp("z@zod");
const TRPCError = imp("TRPCError@@trpc/server");
const router = imp("router@@/server/trpc/init");
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init");
const TRIGGER_SCOPES = imp("TRIGGER_SCOPES@@/lib/triggers/read");
const triggerList = imp("triggerList@@/lib/triggers/read");
const triggerDetail = imp("triggerDetail@@/lib/triggers/read");

// Mirrors templates/api/triggers/route.ts and templates/api/triggers/detail/route.ts — keep them in
// sync. protectedProcedure checks the session on every call.
export const writeTriggersRouter = () => code`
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
});
`;

export default writeTriggersRouter;
