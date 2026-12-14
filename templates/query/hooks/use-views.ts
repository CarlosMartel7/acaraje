import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query")
const useMutation = imp("useMutation@@tanstack/react-query")
const useQueryClient = imp("useQueryClient@@tanstack/react-query")
const apiMutate = imp("apiMutate@@/lib/query/api")
const keepPreviousData = imp("keepPreviousData@@tanstack/react-query")
const apiGet = imp("apiGet@@/lib/query/api")
const queryKeys = imp("queryKeys@@/lib/query/keys")

export const writeUseViewsHook = () => code`
/** Every verified view with its columns, without definitions. */
export function useViews() {
  return ${useQuery}({
    queryKey: ${queryKeys}.views.list,
    queryFn: () => ${apiGet}<Views.ListData>("/api/views"),
  });
}

/** One page of a view's rows; idle until a view is known. Keeps the last page while the next loads. */
export function useViewRows(id: string | null, params: Views.RowsParams) {
  return ${useQuery}({
    queryKey: ${queryKeys}.views.rows(id ?? "", params as unknown as Record<string, unknown>),
    queryFn: () => {
      const search = new URLSearchParams({
        view: id!,
        page: String(params.page),
        pageSize: String(params.pageSize),
        search: params.search,
      });
      if (params.filters) search.set("filters", JSON.stringify(params.filters));
      if (params.sortField) {
        search.set("sortField", params.sortField);
        search.set("sortOrder", params.sortOrder);
      }
      return ${apiGet}<Views.RowsData>(\`/api/views/rows?\${search.toString()}\`);
    },
    enabled: id !== null,
    placeholderData: ${keepPreviousData},
    // A failed read is explained once; retrying it would only repeat the catalog check.
    retry: false,
  });
}

/** Removes a view's page from the panel or restores it (local panels only); the views are listed again. */
export function useSetViewExposure() {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (payload: { id: string; exposed: boolean }) =>
      ${apiMutate}<{ removed: string[] }>("/api/views/exposure", { method: "POST", body: payload }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["views"] }),
  });
}

/** The installed definition an edit starts from, with the views that read it (local panels only); idle until asked. */
export function useViewDefinition(id: string | null) {
  return ${useQuery}({
    queryKey: ${queryKeys}.views.definition(id ?? ""),
    queryFn: () => ${apiGet}<Views.Definition>(\`/api/views/definition?id=\${encodeURIComponent(id ?? "")}\`),
    enabled: id !== null,
    retry: false,
  });
}

export type ViewProposalRequest = { input: Views.ProposalInput; save: boolean; expectedId?: string };

/** Reviews a view change (save: false) or saves it for the CLI (save: true). Local panels only; nothing runs the SQL. */
export function useProposeView() {
  return ${useMutation}({
    mutationFn: (request: ViewProposalRequest) =>
      ${apiMutate}<Views.ProposalReview>("/api/views/proposal", { method: "POST", body: request }),
  });
}
`.toString({ prefix: '"use client";' });

export default writeUseViewsHook;
