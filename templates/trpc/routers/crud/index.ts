import { code, imp } from "ts-poet";

const z = imp("z@zod")
const TRPCError = imp("TRPCError@@trpc/server")
const router = imp("router@@/server/trpc/init")
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init")
const CrudHandlers = imp("t:CrudHandlers@@/server/trpc/routers/crud/types")
const UndoTicket = imp("t:UndoTicket@@/lib/crud/undo")
const redeemPanelUndo = imp("redeemPanelUndo@@/lib/crud/undo-redeem")
const panelAuditContext = imp("panelAuditContext@@/lib/audit/actor")
const UndoError = imp("UndoError@@/lib/crud/undo")
const ReversalError = imp("ReversalError@@/lib/crud/reversals")

// Import alias for a model's handlers — suffixed so a model/table named like a reserved word
// ("delete", "default", ...) still yields a valid identifier.
export const crudHandlersIdentifier = (modelName: string) => `${modelName}Handlers`

// Written to server/trpc/routers/crud/index.ts. One "crud" router for every model (mirroring how
// the REST flavor serves every model under /api/crud/<model>), dispatching on input.model to the
// per-model handlers in ./models/<Model>.ts. Mirrors templates/api/crud/[model]/** — keep in sync.
export const writeCrudRouter = (modelNames: string[]) => {
  const imports = modelNames
    .map((name) => `import { handlers as ${crudHandlersIdentifier(name)} } from "./models/${name}";`)
    .join("\n")
  const entries = modelNames
    .map((name) => `  ${JSON.stringify(name)}: ${crudHandlersIdentifier(name)},`)
    .join("\n")

  return code`
${imports}

const HANDLERS: Record<string, ${CrudHandlers}> = {
${entries}
};

function handlersFor(model: string): ${CrudHandlers} {
  const handlers = HANDLERS[model];
  if (!handlers) throw new ${TRPCError}({ code: "NOT_FOUND", message: \`Unknown model "\${model}"\` });
  return handlers;
}

const modelInput = ${z}.object({ model: ${z}.string() });

/** Runs one handler write offering Undo: its result, with the ticket (null when it can't be undone). */
async function withUndo<T>(write: (onUndo: (ticket: ${UndoTicket} | null) => void) => Promise<T>): Promise<{ result: T; undo: ${UndoTicket} | null }> {
  let undo: ${UndoTicket} | null = null;
  const result = await write((ticket) => {
    undo = ticket;
  });
  return { result, undo };
}

// The filter tree's shape (Crud.FilterInput). Field names, operators per field kind, values and
// relations are validated against the model by lib/crud/resolve-filters.ts in the handler.
const filterCondition = ${z}.object({
  type: ${z}.literal("condition").optional(),
  field: ${z}.string(),
  operator: ${z}.enum(["contains", "startsWith", "endsWith", "equals", "not", "gt", "gte", "lt", "lte"]),
  value: ${z}.string(),
});

const filterGroup: ${z}.ZodType<Crud.FilterGroup> = ${z}.lazy(() =>
  ${z}.object({
    type: ${z}.literal("group"),
    combinator: ${z}.enum(["and", "or"]),
    not: ${z}.boolean().optional(),
    children: ${z}.array(${z}.union([filterCondition, filterGroup, relationFilter])),
  }),
);

const relationFilter: ${z}.ZodType<Crud.RelationFilter> = ${z}.lazy(() =>
  ${z}.object({
    type: ${z}.literal("relation"),
    relation: ${z}.string(),
    mode: ${z}.enum(["some", "every", "none"]),
    where: filterGroup.optional(),
  }),
);

// A bulk request's shape is checked against the model by lib/crud/bulk-records.ts in the handler.
const bulkInput = modelInput.extend({
  target: ${z}.unknown(),
  changes: ${z}.unknown(),
  timeZone: ${z}.string().optional(),
  overrides: ${z}.unknown().optional(),
});

/** The model's handlers, when they implement Bulk Update; a protected handler file written before
 *  it existed doesn't. */
function bulkHandlers(model: string): Required<Pick<${CrudHandlers}, "bulkPreview" | "bulkUpdate">> {
  const handlers = handlersFor(model);
  if (!handlers.bulkPreview || !handlers.bulkUpdate) {
    throw new ${TRPCError}({
      code: "PRECONDITION_FAILED",
      message: \`Bulk Update isn't available for \${model}: its protected handlers predate Bulk Update\`,
    });
  }
  return handlers as Required<Pick<${CrudHandlers}, "bulkPreview" | "bulkUpdate">>;
}

export const crudRouter = ${router}({
  list: ${protectedProcedure}
    .input(
      modelInput.extend({
        page: ${z}.number().int().min(1).default(1),
        pageSize: ${z}.number().int().min(1).default(20),
        search: ${z}.string().default(""),
        filters: ${z}.union([filterGroup, ${z}.array(filterCondition)]).optional(),
        sortField: ${z}.string().optional(),
        sortOrder: ${z}.enum(["asc", "desc"]).optional(),
      }),
    )
    .query(({ input }) => handlersFor(input.model).list(input)),

  get: ${protectedProcedure}
    .input(modelInput.extend({ id: ${z}.string() }))
    .query(({ input }) => handlersFor(input.model).get(input.id)),

  /** Relation-picker options. \`cursor\` is the page number, so this works with both
   *  queryOptions() and infiniteQueryOptions(). */
  options: ${protectedProcedure}
    .input(modelInput.extend({ search: ${z}.string().default(""), cursor: ${z}.number().int().min(1).nullish() }))
    .query(({ input }) => handlersFor(input.model).options(input.cursor ?? 1, input.search.trim())),

  create: ${protectedProcedure}
    .input(modelInput.extend({ data: ${z}.record(${z}.string(), ${z}.unknown()) }))
    .mutation(({ input }) => handlersFor(input.model).create(input.data)),

  update: ${protectedProcedure}
    .input(modelInput.extend({ id: ${z}.string(), data: ${z}.record(${z}.string(), ${z}.unknown()) }))
    .mutation(({ input }) => handlersFor(input.model).update(input.id, input.data)),

  delete: ${protectedProcedure}
    .input(modelInput.extend({ id: ${z}.string() }))
    .mutation(({ input }) => handlersFor(input.model).delete(input.id)),

  /** create, update and delete for a caller that offers Undo: { result, undo } (lib/crud/undo.ts). */
  createWithUndo: ${protectedProcedure}
    .input(modelInput.extend({ data: ${z}.record(${z}.string(), ${z}.unknown()) }))
    .mutation(({ input }) => withUndo((onUndo) => handlersFor(input.model).create(input.data, onUndo))),

  updateWithUndo: ${protectedProcedure}
    .input(modelInput.extend({ id: ${z}.string(), data: ${z}.record(${z}.string(), ${z}.unknown()) }))
    .mutation(({ input }) => withUndo((onUndo) => handlersFor(input.model).update(input.id, input.data, onUndo))),

  deleteWithUndo: ${protectedProcedure}
    .input(modelInput.extend({ id: ${z}.string() }))
    .mutation(({ input }) => withUndo((onUndo) => handlersFor(input.model).delete(input.id, onUndo))),

  /** Runs an Undo once, for the account that made the write. Refusals carry their reason. */
  redeemUndo: ${protectedProcedure}
    .input(${z}.object({ id: ${z}.string().min(1) }))
    .mutation(async ({ input }) => {
      try {
        return await ${redeemPanelUndo}(input.id, (await ${panelAuditContext}("Undo")).actor);
      } catch (err) {
        if (err instanceof ${UndoError}) throw new ${TRPCError}({ code: err.trpcCode, message: err.message, cause: { reason: "unavailable" } });
        if (err instanceof ${ReversalError}) throw new ${TRPCError}({ code: err.trpcCode, message: err.message, cause: { reason: err.reason } });
        throw err;
      }
    }),

  deleteMany: ${protectedProcedure}
    .input(modelInput.extend({ ids: ${z}.array(${z}.string()).min(1, "No ids provided") }))
    .mutation(({ input }) => handlersFor(input.model).deleteMany(input.ids)),

  deleteAll: ${protectedProcedure}
    .input(modelInput)
    .mutation(({ input }) => handlersFor(input.model).deleteAll()),

  /** One batch of copies of a record (see lib/crud/duplicate-records.ts). */
  duplicate: ${protectedProcedure}
    .input(
      modelInput.extend({
        id: ${z}.string(),
        copies: ${z}.number(),
        sourceVersion: ${z}.string(),
        values: ${z}.record(${z}.string(), ${z}.unknown()).optional(),
      }),
    )
    .mutation(({ input }) => {
      const { model, id, ...request } = input;
      const handlers = handlersFor(model);
      if (!handlers.duplicate) {
        throw new ${TRPCError}({
          code: "PRECONDITION_FAILED",
          message: \`Duplication isn't available for \${model}: its protected handlers predate duplication\`,
        });
      }
      return handlers.duplicate(id, request);
    }),

  /** Bulk Update's read-only review of a change (see lib/crud/bulk-records.ts). A mutation, since
   *  a selection of ids doesn't belong in a URL; nothing is written. */
  bulkPreview: ${protectedProcedure}
    .input(bulkInput)
    .mutation(({ input }) => {
      const { model, ...request } = input;
      return bulkHandlers(model).bulkPreview(request);
    }),

  /** Bulk Update's confirmed write of a reviewed change (see lib/crud/bulk-records.ts). */
  bulkUpdate: ${protectedProcedure}
    .input(bulkInput.extend({ reviewed: ${z}.unknown() }))
    .mutation(({ input }) => {
      const { model, ...request } = input;
      return bulkHandlers(model).bulkUpdate(request);
    }),
});
`
}

export default writeCrudRouter;
