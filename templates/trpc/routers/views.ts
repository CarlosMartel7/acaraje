import { code, imp } from "ts-poet";

const router = imp("router@@/server/trpc/init")
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init")
const internalError = imp("internalError@@/server/trpc/init")
const TRPCError = imp("TRPCError@@trpc/server")
const z = imp("z@zod")
const viewList = imp("viewList@@/lib/views/catalog")
const readViewRows = imp("readViewRows@@/lib/views/read")
const changeViewExposure = imp("changeViewExposure@@/lib/views/manage")

const CODES = `{ 400: "BAD_REQUEST", 403: "FORBIDDEN", 404: "NOT_FOUND", 500: "INTERNAL_SERVER_ERROR" } as const`

// Mirrors templates/api/views/route.ts, rows/route.ts and exposure/route.ts — keep them in sync.
// Rows are read-only: the one mutation, setExposure, changes which pages the panel shows
// (acaraje.views.json), never the database, and only in a panel started with next dev.
export const writeViewsRouter = () => code`
const CODES = ${CODES};

export const viewsRouter = ${router}({
  list: ${protectedProcedure}.query((): Views.ListData => {
    try {
      return ${viewList}();
    } catch (err) {
      ${internalError}(err, "Failed to read views");
    }
  }),
  rows: ${protectedProcedure}
    .input(
      ${z}.object({
        id: ${z}.string(),
        page: ${z}.number().optional(),
        pageSize: ${z}.number().optional(),
        search: ${z}.string().optional(),
        filters: ${z}.unknown().optional(),
        sortField: ${z}.string().optional(),
        sortOrder: ${z}.string().optional(),
      }),
    )
    .query(async ({ input }): Promise<Views.RowsData> => {
      const { id, ...request } = input;
      let result: Awaited<ReturnType<typeof ${readViewRows}>>;
      try {
        result = await ${readViewRows}(id, request);
      } catch (err) {
        ${internalError}(err, "Failed to read the view");
      }
      // The messages are the panel's own (a validation error or the failure's explanation).
      if (!result.ok) throw new ${TRPCError}({ code: CODES[result.status], message: result.error });
      return result.data;
    }),
  setExposure: ${protectedProcedure}
    .input(${z}.object({ id: ${z}.string().min(1), exposed: ${z}.boolean() }))
    .mutation(({ input }): { removed: string[] } => {
      const result = ${changeViewExposure}(input.id, input.exposed);
      if (!result.ok) throw new ${TRPCError}({ code: CODES[result.status], message: result.error });
      return { removed: result.removed };
    }),
});
`;

export default writeViewsRouter;
