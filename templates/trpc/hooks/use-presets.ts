import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query")
const useMutation = imp("useMutation@@tanstack/react-query")
const useQueryClient = imp("useQueryClient@@tanstack/react-query")
const useTRPC = imp("useTRPC@@/lib/trpc/client")
const PresetList = imp("t:PresetList@@/lib/presets/store")
const useTRPCClient = imp("useTRPCClient@@/lib/trpc/client")

// tRPC flavor of templates/query/hooks/use-presets.ts — same exports, same return shapes.
export const writeTrpcUsePresetsHook = () => code`
// Pinned to the contract's types: the JSON on the wire is the same in both flavors.
const asPresetList = (data: unknown) => data as ${PresetList};

export function usePresets(source: string | null) {
  const trpc = ${useTRPC}();
  return ${useQuery}(
    trpc.presets.list.queryOptions({ source: source ?? "" }, { enabled: source !== null, retry: false, select: asPresetList }),
  );
}

function useInvalidatePresets() {
  const trpc = ${useTRPC}();
  const queryClient = ${useQueryClient}();
  return () => queryClient.invalidateQueries(trpc.presets.pathFilter());
}

export function useCreatePreset() {
  const trpc = ${useTRPC}();
  const invalidate = useInvalidatePresets();
  return ${useMutation}(trpc.presets.create.mutationOptions({ onSettled: invalidate }));
}

export function useUpdatePreset() {
  const trpc = ${useTRPC}();
  const invalidate = useInvalidatePresets();
  return ${useMutation}(trpc.presets.update.mutationOptions({ onSettled: invalidate }));
}

export function useRenamePreset() {
  const trpc = ${useTRPC}();
  const invalidate = useInvalidatePresets();
  return ${useMutation}(trpc.presets.rename.mutationOptions({ onSettled: invalidate }));
}

/** Takes the preset id, like the REST flavor. */
export function useDeletePreset() {
  const client = ${useTRPCClient}();
  const invalidate = useInvalidatePresets();
  return ${useMutation}({ mutationFn: (id: string) => client.presets.remove.mutate({ id }), onSettled: invalidate });
}

/** Whether a save was refused because the table already has a preset with that name. */
export function isDuplicatePresetName(err: unknown): boolean {
  return (err as { data?: { code?: string } } | null)?.data?.code === "CONFLICT";
}
`.toString({ prefix: '"use client";' });

export default writeTrpcUsePresetsHook;
