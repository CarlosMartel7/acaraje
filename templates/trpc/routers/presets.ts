import { code, imp } from "ts-poet";

const z = imp("z@zod");
const TRPCError = imp("TRPCError@@trpc/server");
const router = imp("router@@/server/trpc/init");
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init");
const internalError = imp("internalError@@/server/trpc/init");
const PresetError = imp("PresetError@@/lib/presets/store");
const PresetList = imp("t:PresetList@@/lib/presets/store");
const listPresets = imp("listPresets@@/lib/presets/store");
const createPreset = imp("createPreset@@/lib/presets/store");
const updatePreset = imp("updatePreset@@/lib/presets/store");
const renamePreset = imp("renamePreset@@/lib/presets/store");
const deletePreset = imp("deletePreset@@/lib/presets/store");
const TablePreset = imp("t:TablePreset@@/lib/presets/contract");

const CODES = `{ 400: "BAD_REQUEST", 404: "NOT_FOUND", 409: "CONFLICT", 412: "PRECONDITION_FAILED", 413: "PAYLOAD_TOO_LARGE", 503: "SERVICE_UNAVAILABLE" } as const`;

// Mirrors templates/api/presets/route.ts and [id]/route.ts — keep them in sync. Inputs are only
// shaped here; lib/presets/store.ts validates them against the preset contract and the table.
export const writePresetsRouter = () => code`
const CODES = ${CODES};

/** A refused change keeps its message (the panel's own); anything else answers \`fallback\`. */
async function run<T>(work: () => Promise<T>, fallback: string): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ${PresetError}) throw new ${TRPCError}({ code: CODES[err.status], message: err.message, cause: err });
    ${internalError}(err, fallback);
  }
}

export const presetsRouter = ${router}({
  list: ${protectedProcedure}
    .input(${z}.object({ source: ${z}.string() }))
    .query(({ input }): Promise<${PresetList}> => run(() => ${listPresets}(input.source), "Failed to read the presets")),
  create: ${protectedProcedure}
    .input(${z}.object({ source: ${z}.string(), name: ${z}.string(), settings: ${z}.unknown() }))
    .mutation(({ input }): Promise<${TablePreset}> => run(() => ${createPreset}(input), "Failed to save the preset")),
  update: ${protectedProcedure}
    .input(${z}.object({ id: ${z}.string(), settings: ${z}.unknown() }))
    .mutation(({ input }): Promise<${TablePreset}> => run(() => ${updatePreset}(input.id, input.settings), "Failed to save the preset")),
  rename: ${protectedProcedure}
    .input(${z}.object({ id: ${z}.string(), name: ${z}.string() }))
    .mutation(({ input }): Promise<${TablePreset}> => run(() => ${renamePreset}(input.id, input.name), "Failed to save the preset")),
  remove: ${protectedProcedure}
    .input(${z}.object({ id: ${z}.string() }))
    .mutation(({ input }) => run(() => ${deletePreset}(input.id), "Failed to delete the preset")),
});
`;

export default writePresetsRouter;
