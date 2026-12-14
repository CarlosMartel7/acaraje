import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query")
const useMutation = imp("useMutation@@tanstack/react-query")
const useQueryClient = imp("useQueryClient@@tanstack/react-query")
const keepPreviousData = imp("keepPreviousData@@tanstack/react-query")
const useTRPC = imp("useTRPC@@/lib/trpc/client")

// tRPC flavor of templates/query/hooks/use-views.ts — same exports, same return shapes.
export const writeTrpcUseViewsHook = () => code`
export function useViews() {
  const trpc = ${useTRPC}();
  return ${useQuery}(trpc.views.list.queryOptions());
}

export function useViewRows(id: string | null, params: Views.RowsParams) {
  const trpc = ${useTRPC}();
  return ${useQuery}({
    ...trpc.views.rows.queryOptions({
      id: id ?? "",
      page: params.page,
      pageSize: params.pageSize,
      search: params.search,
      filters: params.filters ?? undefined,
      sortField: params.sortField,
      sortOrder: params.sortOrder,
    }),
    enabled: id !== null,
    placeholderData: ${keepPreviousData},
    retry: false,
  });
}

export function useSetViewExposure() {
  const trpc = ${useTRPC}();
  const queryClient = ${useQueryClient}();
  return ${useMutation}(
    trpc.views.setExposure.mutationOptions({
      onSettled: () => queryClient.invalidateQueries(trpc.views.pathFilter()),
    }),
  );
}

export function useViewDefinition(id: string | null) {
  const trpc = ${useTRPC}();
  return ${useQuery}({ ...trpc.viewChanges.definition.queryOptions({ id: id ?? "" }), enabled: id !== null, retry: false });
}

export type ViewProposalRequest = { input: Views.ProposalInput; save: boolean };

export function useProposeView() {
  const trpc = ${useTRPC}();
  return ${useMutation}(trpc.viewChanges.propose.mutationOptions());
}
`.toString({ prefix: '"use client";' });

export default writeTrpcUseViewsHook;
