import { code, imp } from "ts-poet";

const useInfiniteQuery = imp("useInfiniteQuery@@tanstack/react-query")
const useMutation = imp("useMutation@@tanstack/react-query")
const useQuery = imp("useQuery@@tanstack/react-query")
const useQueryClient = imp("useQueryClient@@tanstack/react-query")
const apiGet = imp("apiGet@@/lib/query/api")
const apiMutate = imp("apiMutate@@/lib/query/api")
const apiMutateResponse = imp("apiMutateResponse@@/lib/query/api")
const UNDO_HEADER = imp("UNDO_HEADER@@/lib/crud/undo-contract")
const readUndoTicket = imp("readUndoTicket@@/lib/crud/undo-contract")
const UndoTicket = imp("t:UndoTicket@@/lib/crud/undo-contract")
const ReversalOutcome = imp("t:ReversalOutcome@@/lib/crud/reversals")
const ApiError = imp("ApiError@@/lib/query/api")
const queryKeys = imp("queryKeys@@/lib/query/keys")
const completeFilters = imp("completeFilters@@/lib/crud/resolve-filters")
const DuplicateOutcome = imp("t:DuplicateOutcome@@/lib/crud/duplicate-records")
const CRUD_DELETE_ALL_SENTINEL = imp("CRUD_DELETE_ALL_SENTINEL@@/components/routes/crud/[model]/delete-modal")
const BulkPreviewResult = imp("t:BulkPreviewResult@@/lib/crud/bulk-records")
const BulkCommitResult = imp("t:BulkCommitResult@@/lib/crud/bulk-records")
const BulkRequest = imp("t:BulkRequest@@/lib/crud/bulk-records")
const BulkReviewed = imp("t:BulkReviewed@@/lib/crud/bulk-records")

export const writeUseCrudHook = () => code`
export interface CrudListParams {
  page: number;
  pageSize: number;
  search: string;
  filters?: Crud.FilterGroup;
  sortField?: string;
  sortOrder?: Crud.SortOrder;
}

/** The filters a list request sends: the tree minus conditions still waiting for a value. */
function filtersParamOf(filters: Crud.FilterGroup | undefined): string {
  const complete = filters ? ${completeFilters}(filters) : null;
  return complete ? JSON.stringify(complete) : "";
}

function crudListUrl(model: string, params: CrudListParams): string {
  const filtersParam = filtersParamOf(params.filters);
  const qs = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize),
    search: params.search,
  });
  if (filtersParam) qs.set("filters", filtersParam);
  if (params.sortField) {
    qs.set("sortField", params.sortField);
    qs.set("sortOrder", params.sortOrder ?? "desc");
  }
  return \`/api/crud/\${model}?\${qs}\`;
}

export function useCrudList(model: string, params: CrudListParams) {
  const filtersParam = filtersParamOf(params.filters);
  return ${useQuery}({
    queryKey: ${queryKeys}.crud.list(model, { ...params, filters: filtersParam }),
    queryFn: () => ${apiGet}<Crud.PageData>(crudListUrl(model, params)),
    enabled: !!model,
  });
}

export function useCrudRecord(model: string, id: string) {
  return ${useQuery}({
    queryKey: ${queryKeys}.crud.detail(model, id),
    queryFn: () => ${apiGet}<Crud.RecordRow>(\`/api/crud/\${model}/\${id}\`),
    enabled: !!model && !!id,
  });
}

function crudOptionsUrl(model: string, page: number, search: string): string {
  const qs = new URLSearchParams({ page: String(page) });
  if (search) qs.set("search", search);
  return \`/api/crud/\${model}/options?\${qs}\`;
}

export function useCrudOptions(model: string, enabled = true) {
  return ${useQuery}({
    queryKey: ${queryKeys}.crud.options(model),
    queryFn: () => ${apiGet}<Crud.OptionsPage>(crudOptionsUrl(model, 1, "")),
    enabled: enabled && !!model,
  });
}

/** Paginated + searchable variant for the relation picker, which lets the user type a term
 *  (confirmed via a search button or Enter) and infinite-scroll through matching results. */
export function useCrudOptionsInfinite(model: string, search: string, enabled = true) {
  return ${useInfiniteQuery}({
    queryKey: ${queryKeys}.crud.options(model, search),
    queryFn: ({ pageParam }) => ${apiGet}<Crud.OptionsPage>(crudOptionsUrl(model, pageParam, search)),
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) => (lastPage.hasMore ? allPages.length + 1 : undefined),
    enabled: enabled && !!model,
  });
}

export function useCrudCreate(model: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (data: Record<string, unknown>) => ${apiMutate}<Crud.RecordRow>(\`/api/crud/\${model}\`, { method: "POST", body: data }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ${queryKeys}.crud.all(model) });
    },
  });
}

export function useCrudUpdate(model: string, id: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (data: Record<string, unknown>) =>
      ${apiMutate}<Crud.RecordRow>(\`/api/crud/\${model}/\${id}\`, { method: "PUT", body: data }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ${queryKeys}.crud.all(model) });
      queryClient.setQueryData(${queryKeys}.crud.detail(model, id), updated);
    },
  });
}

/** A single-record write made offering Undo: its result, and the ticket (null when it can't be undone). */
export interface Undoable<T> {
  result: T;
  undo: ${UndoTicket} | null;
}

// A write that asks for Undo, and the ticket its response carries (lib/crud/undo-contract.ts).
async function undoableMutate<T>(url: string, options: { method: "POST" | "PUT" | "DELETE"; body?: unknown }): Promise<Undoable<T>> {
  const { data, headers } = await ${apiMutateResponse}<T>(url, { ...options, headers: { [${UNDO_HEADER}]: "1" } });
  return { result: data, undo: ${readUndoTicket}(headers.get(${UNDO_HEADER})) };
}

/** useCrudCreate, offering Undo: answers { result, undo }. */
export function useCrudCreateWithUndo(model: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (data: Record<string, unknown>) => undoableMutate<Crud.RecordRow>(\`/api/crud/\${model}\`, { method: "POST", body: data }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ${queryKeys}.crud.all(model) });
    },
  });
}

/** useCrudUpdate, offering Undo: answers { result, undo }. */
export function useCrudUpdateWithUndo(model: string, id: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (data: Record<string, unknown>) => undoableMutate<Crud.RecordRow>(\`/api/crud/\${model}/\${id}\`, { method: "PUT", body: data }),
    onSuccess: ({ result }) => {
      queryClient.invalidateQueries({ queryKey: ${queryKeys}.crud.all(model) });
      queryClient.setQueryData(${queryKeys}.crud.detail(model, id), result);
    },
  });
}

/** Deletes one record offering Undo: answers { result, undo }. */
export function useCrudDeleteWithUndo(model: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (id: string) => undoableMutate<{ success: true }>(\`/api/crud/\${model}/\${id}\`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ${queryKeys}.crud.all(model) });
    },
  });
}

/**
 * Redeems an Undo ticket (POST /api/undo). A refusal throws an ApiError whose reason says why
 * (unavailable, changed, key-in-use, related-records, ...). Success refreshes the model's lists
 * and records, and the reversed record's history.
 */
export function useCrudUndo(model: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (ticketId: string) => ${apiMutate}<${ReversalOutcome}>("/api/undo", { method: "POST", body: { id: ticketId } }),
    onSuccess: (outcome) => {
      // The record as stored now, for a page showing it (an edit form); refetched with the rest.
      if (outcome.record) queryClient.setQueryData(${queryKeys}.crud.detail(model, outcome.id), outcome.record);
      void queryClient.invalidateQueries({ queryKey: ${queryKeys}.crud.all(model) });
      void queryClient.invalidateQueries({ queryKey: ${queryKeys}.audit.history(outcome.model, outcome.id) });
    },
  });
}

/** One duplication: see lib/crud/duplicate-records.ts. */
export interface CrudDuplicateInput {
  id: string;
  copies: number;
  sourceVersion: string;
  values?: Record<string, unknown>;
}

export function useCrudDuplicate(model: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: async ({ id, ...request }: CrudDuplicateInput) => {
      try {
        return await ${apiMutate}<${DuplicateOutcome}>(\`/api/crud/\${model}/\${encodeURIComponent(id)}\`, { method: "POST", body: request });
      } catch (err) {
        // A protected [id] route written before duplication existed has no POST handler.
        if (err instanceof ${ApiError} && err.status === 405) {
          throw new Error(\`Duplication isn't available for \${model}: its protected [id] route predates duplication\`);
        }
        throw err;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ${queryKeys}.crud.all(model) });
    },
  });
}

export function useCrudDelete(model: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: async (ids: string[]) => {
      if (ids.length === 1 && ids[0] === ${CRUD_DELETE_ALL_SENTINEL}) {
        return ${apiMutate}(\`/api/crud/\${model}\`, { method: "DELETE", body: { all: true } });
      }
      if (ids.length === 1) {
        return ${apiMutate}(\`/api/crud/\${model}/\${ids[0]}\`, { method: "DELETE" });
      }
      return ${apiMutate}(\`/api/crud/\${model}\`, { method: "DELETE", body: { ids } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ${queryKeys}.crud.all(model) });
    },
  });
}

/** A Bulk Update request (lib/crud/bulk-records.ts); a confirmed one carries back its review. */
export type CrudBulkInput = ${BulkRequest} & { reviewed?: ${BulkReviewed} };

/** A protected collection route written before Bulk Update existed has no PATCH handler. */
function bulkUnavailable(model: string, err: unknown): unknown {
  return err instanceof ${ApiError} && err.status === 405
    ? new Error(\`Bulk Update isn't available for \${model}: its protected route predates Bulk Update\`)
    : err;
}

/** The read-only review of a bulk change. Nothing is written. */
export function useCrudBulkPreview(model: string) {
  return ${useMutation}({
    mutationFn: async (request: CrudBulkInput) => {
      try {
        return await ${apiMutate}<${BulkPreviewResult}>(\`/api/crud/\${model}\`, { method: "PATCH", body: { intent: "preview", ...request } });
      } catch (err) {
        throw bulkUnavailable(model, err);
      }
    },
  });
}

/** Commits a reviewed bulk change, all or nothing; the list refreshes after an update. */
export function useCrudBulkUpdate(model: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: async (request: CrudBulkInput) => {
      try {
        return await ${apiMutate}<${BulkCommitResult}>(\`/api/crud/\${model}\`, { method: "PATCH", body: { intent: "commit", ...request } });
      } catch (err) {
        throw bulkUnavailable(model, err);
      }
    },
    onSuccess: (result) => {
      if (result.status === "updated") queryClient.invalidateQueries({ queryKey: ${queryKeys}.crud.all(model) });
    },
  });
}
`.toString({ prefix: '"use client";' });

export default writeUseCrudHook;
