import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query")
const useMutation = imp("useMutation@@tanstack/react-query")
const useQueryClient = imp("useQueryClient@@tanstack/react-query")
const apiGet = imp("apiGet@@/lib/query/api")
const apiMutate = imp("apiMutate@@/lib/query/api")
const ApiError = imp("ApiError@@/lib/query/api")
const queryKeys = imp("queryKeys@@/lib/query/keys")
const PresetList = imp("t:PresetList@@/lib/presets/store")
const TablePreset = imp("t:TablePreset@@/lib/presets/contract")
const PresetSettings = imp("t:PresetSettings@@/lib/presets/contract")

// Saved Table Presets over /api/presets. The tRPC flavor (templates/trpc/hooks/use-presets.ts)
// has the same exports and return shapes.
export const writeUsePresetsHook = () => code`
/** One table's shared presets (by source key), or why they're unavailable; idle without a source. */
export function usePresets(source: string | null) {
  return ${useQuery}({
    queryKey: ${queryKeys}.presets.list(source ?? ""),
    queryFn: () => ${apiGet}<${PresetList}>("/api/presets?source=" + encodeURIComponent(source ?? "")),
    enabled: source !== null,
    // A storage failure is reported in the table once; retrying would only repeat it.
    retry: false,
  });
}

/** Every change reads the shared list again: other admins may have changed it too. */
function useInvalidatePresets() {
  const queryClient = ${useQueryClient}();
  return () => queryClient.invalidateQueries({ queryKey: ${queryKeys}.presets.all });
}

export function useCreatePreset() {
  const invalidate = useInvalidatePresets();
  return ${useMutation}({
    mutationFn: (input: { source: string; name: string; settings: ${PresetSettings} }) =>
      ${apiMutate}<${TablePreset}>("/api/presets", { method: "POST", body: input }),
    onSettled: invalidate,
  });
}

export function useUpdatePreset() {
  const invalidate = useInvalidatePresets();
  return ${useMutation}({
    mutationFn: ({ id, settings }: { id: string; settings: ${PresetSettings} }) =>
      ${apiMutate}<${TablePreset}>("/api/presets/" + encodeURIComponent(id), { method: "PUT", body: { settings } }),
    onSettled: invalidate,
  });
}

export function useRenamePreset() {
  const invalidate = useInvalidatePresets();
  return ${useMutation}({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      ${apiMutate}<${TablePreset}>("/api/presets/" + encodeURIComponent(id), { method: "PUT", body: { name } }),
    onSettled: invalidate,
  });
}

export function useDeletePreset() {
  const invalidate = useInvalidatePresets();
  return ${useMutation}({
    mutationFn: (id: string) => ${apiMutate}<{ deleted: string }>("/api/presets/" + encodeURIComponent(id), { method: "DELETE" }),
    onSettled: invalidate,
  });
}

/** Whether a save was refused because the table already has a preset with that name. */
export function isDuplicatePresetName(err: unknown): boolean {
  return err instanceof ${ApiError} && err.status === 409;
}
`.toString({ prefix: '"use client";' });

export default writeUsePresetsHook;
