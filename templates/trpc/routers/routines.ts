import { code, imp } from "ts-poet";

const router = imp("router@@/server/trpc/init")
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init")
const internalError = imp("internalError@@/server/trpc/init")
const TRPCError = imp("TRPCError@@trpc/server")
const z = imp("z@zod")
const routineList = imp("routineList@@/lib/routines")
const routineDetail = imp("routineDetail@@/lib/routines")

// Mirrors templates/api/routines/route.ts and templates/api/routines/[id]/route.ts — keep them in sync.
export const writeRoutinesRouter = () => code`
export const routinesRouter = ${router}({
  list: ${protectedProcedure}.query((): Routines.ListData => {
    try {
      return ${routineList}();
    } catch (err) {
      ${internalError}(err, "Failed to read routines");
    }
  }),
  get: ${protectedProcedure}.input(${z}.object({ id: ${z}.string() })).query(({ input }): Routines.Detail => {
    let detail: Routines.Detail | null;
    try {
      detail = ${routineDetail}(input.id);
    } catch (err) {
      ${internalError}(err, "Failed to read the routine");
    }
    if (!detail) throw new ${TRPCError}({ code: "NOT_FOUND", message: "Routine not found" });
    return detail;
  }),
});
`;

export default writeRoutinesRouter;
