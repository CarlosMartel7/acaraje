import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query")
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
`.toString({ prefix: '"use client";' });

export default writeTrpcUseViewsHook;
