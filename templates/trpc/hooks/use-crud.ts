import { code, imp } from "ts-poet";

const useInfiniteQuery = imp("useInfiniteQuery@@tanstack/react-query")
const useMutation = imp("useMutation@@tanstack/react-query")
const useQuery = imp("useQuery@@tanstack/react-query")
const useQueryClient = imp("useQueryClient@@tanstack/react-query")
const useTRPC = imp("useTRPC@@/lib/trpc/client")
const useTRPCClient = imp("useTRPCClient@@/lib/trpc/client")
const completeFilters = imp("completeFilters@@/lib/crud/resolve-filters")
const DuplicateOutcome = imp("t:DuplicateOutcome@@/lib/crud/duplicate-records")
const CRUD_DELETE_ALL_SENTINEL = imp("CRUD_DELETE_ALL_SENTINEL@@/components/routes/crud/[model]/delete-modal")
const BulkPreviewResult = imp("t:BulkPreviewResult@@/lib/crud/bulk-records")
const BulkCommitResult = imp("t:BulkCommitResult@@/lib/crud/bulk-records")
const BulkRequest = imp("t:BulkRequest@@/lib/crud/bulk-records")
const BulkReviewed = imp("t:BulkReviewed@@/lib/crud/bulk-records")
const UndoTicket = imp("t:UndoTicket@@/lib/crud/undo-contract")
const ReversalOutcome = imp("t:ReversalOutcome@@/lib/crud/reversals")

// tRPC flavor of templates/query/hooks/use-crud.ts — same exports, same return shapes.
export const writeTrpcUseCrudHook = () => code`
export interface CrudListParams {
  page: number;
  pageSize: number;
  search: string;
  filters?: Crud.FilterGroup;
  sortField?: string;
  sortOrder?: Crud.SortOrder;
}

// tRPC infers responses as their JSON-serialized form, which mangles Record<string, any> rows.
// Pin the data to the same global Crud.* types the REST hooks use — the JSON on the wire is
// identical in both flavors.
const asPageData = (data: unknown) => data as Crud.PageData;
const asRecordRow = (data: unknown) => data as Crud.RecordRow;

/** Every crud.* query cached for one model — the tRPC counterpart of queryKeys.crud.all(model). */
function useCrudModelFilter(model: string) {
  const trpc = ${useTRPC}();
  return {
    ...trpc.crud.pathFilter(),
    predicate: (query: { queryKey: readonly unknown[] }) =>
      (query.queryKey[1] as { input?: { model?: string } } | undefined)?.input?.model === model,
  };
}

export function useCrudList(model: string, params: CrudListParams) {
  const trpc = ${useTRPC}();
  return ${useQuery}(
    trpc.crud.list.queryOptions(
      {
        model,
        ...params,
        // Conditions still waiting for a value aren't sent.
        filters: (params.filters && ${completeFilters}(params.filters)) || undefined,
        sortField: params.sortField || undefined,
        sortOrder: params.sortField ? (params.sortOrder ?? "desc") : undefined,
      },
      { enabled: !!model, select: asPageData },
    ),
  );
}

export function useCrudRecord(model: string, id: string) {
  const trpc = ${useTRPC}();
  return ${useQuery}(trpc.crud.get.queryOptions({ model, id }, { enabled: !!model && !!id, select: asRecordRow }));
}

export function useCrudOptions(model: string, enabled = true) {
  const trpc = ${useTRPC}();
  return ${useQuery}(trpc.crud.options.queryOptions({ model, search: "" }, { enabled: enabled && !!model }));
}

/** Paginated + searchable variant for the relation picker, which lets the user type a term
 *  (confirmed via a search button or Enter) and infinite-scroll through matching results. */
export function useCrudOptionsInfinite(model: string, search: string, enabled = true) {
  const trpc = ${useTRPC}();
  return ${useInfiniteQuery}(
    trpc.crud.options.infiniteQueryOptions(
      { model, search },
      {
        initialCursor: 1,
        getNextPageParam: (lastPage, allPages) => (lastPage.hasMore ? allPages.length + 1 : undefined),
        enabled: enabled && !!model,
      },
    ),
  );
}

export function useCrudCreate(model: string) {
  const trpcClient = ${useTRPCClient}();
  const queryClient = ${useQueryClient}();
  const modelFilter = useCrudModelFilter(model);
  return ${useMutation}({
    mutationFn: (data: Record<string, unknown>) => trpcClient.crud.create.mutate({ model, data }),
    onSuccess: () => {
      queryClient.invalidateQueries(modelFilter);
    },
  });
}

export function useCrudUpdate(model: string, id: string) {
  const trpcClient = ${useTRPCClient}();
  const trpc = ${useTRPC}();
  const queryClient = ${useQueryClient}();
  const modelFilter = useCrudModelFilter(model);
  return ${useMutation}({
    mutationFn: (data: Record<string, unknown>) => trpcClient.crud.update.mutate({ model, id, data }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries(modelFilter);
      queryClient.setQueryData(trpc.crud.get.queryKey({ model, id }), updated);
    },
  });
}

/** A single-record write made offering Undo: its result, and the ticket (null when it can't be undone). */
export interface Undoable<T> {
  result: T;
  undo: ${UndoTicket} | null;
}

/** useCrudCreate, offering Undo: answers { result, undo }. */
export function useCrudCreateWithUndo(model: string) {
  const trpcClient = ${useTRPCClient}();
  const queryClient = ${useQueryClient}();
  const modelFilter = useCrudModelFilter(model);
  return ${useMutation}({
    mutationFn: async (data: Record<string, unknown>) =>
      (await trpcClient.crud.createWithUndo.mutate({ model, data })) as unknown as Undoable<Crud.RecordRow>,
    onSuccess: () => {
      queryClient.invalidateQueries(modelFilter);
    },
  });
}

/** useCrudUpdate, offering Undo: answers { result, undo }. */
export function useCrudUpdateWithUndo(model: string, id: string) {
  const trpcClient = ${useTRPCClient}();
  const trpc = ${useTRPC}();
  const queryClient = ${useQueryClient}();
  const modelFilter = useCrudModelFilter(model);
  return ${useMutation}({
    mutationFn: async (data: Record<string, unknown>) =>
      (await trpcClient.crud.updateWithUndo.mutate({ model, id, data })) as unknown as Undoable<Crud.RecordRow>,
    onSuccess: ({ result }) => {
      queryClient.invalidateQueries(modelFilter);
      queryClient.setQueryData(trpc.crud.get.queryKey({ model, id }), result);
    },
  });
}

/** Deletes one record offering Undo: answers { result, undo }. */
export function useCrudDeleteWithUndo(model: string) {
  const trpcClient = ${useTRPCClient}();
  const queryClient = ${useQueryClient}();
  const modelFilter = useCrudModelFilter(model);
  return ${useMutation}({
    mutationFn: async (id: string) => (await trpcClient.crud.deleteWithUndo.mutate({ model, id })) as unknown as Undoable<{ success: true }>,
    onSuccess: () => {
      queryClient.invalidateQueries(modelFilter);
    },
  });
}

/**
 * Redeems an Undo ticket through the CRUD router that existing panels already mount.
 * A refusal throws an Error whose reason says why
 * (unavailable, changed, key-in-use, related-records, ...). Success refreshes the model's lists
 * and records, and the reversed record's history.
 */
export function useCrudUndo(model: string) {
  const trpcClient = ${useTRPCClient}();
  const trpc = ${useTRPC}();
  const queryClient = ${useQueryClient}();
  const modelFilter = useCrudModelFilter(model);
  return ${useMutation}({
    mutationFn: async (ticketId: string) => {
      try {
        return (await trpcClient.crud.redeemUndo.mutate({ id: ticketId })) as unknown as ${ReversalOutcome};
      } catch (err) {
        const reason = (err as { data?: { reason?: unknown } } | null)?.data?.reason;
        throw Object.assign(err instanceof Error ? err : new Error(String(err)), { reason: typeof reason === "string" ? reason : undefined });
      }
    },
    onSuccess: (outcome) => {
      // The record as stored now, for a page showing it (an edit form); refetched with the rest.
      if (outcome.record) queryClient.setQueryData(trpc.crud.get.queryKey({ model, id: outcome.id }), outcome.record as Crud.RecordRow);
      void queryClient.invalidateQueries(modelFilter);
      void queryClient.invalidateQueries({ queryKey: trpc.audit.history.infiniteQueryKey({ model: outcome.model, id: outcome.id }) });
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
  const trpcClient = ${useTRPCClient}();
  const queryClient = ${useQueryClient}();
  const modelFilter = useCrudModelFilter(model);
  return ${useMutation}({
    mutationFn: async (input: CrudDuplicateInput) =>
      (await trpcClient.crud.duplicate.mutate({ model, ...input })) as ${DuplicateOutcome},
    onSuccess: () => {
      queryClient.invalidateQueries(modelFilter);
    },
  });
}

export function useCrudDelete(model: string) {
  const trpcClient = ${useTRPCClient}();
  const queryClient = ${useQueryClient}();
  const modelFilter = useCrudModelFilter(model);
  return ${useMutation}({
    mutationFn: async (ids: string[]) => {
      if (ids.length === 1 && ids[0] === ${CRUD_DELETE_ALL_SENTINEL}) {
        return trpcClient.crud.deleteAll.mutate({ model });
      }
      if (ids.length === 1) {
        return trpcClient.crud.delete.mutate({ model, id: ids[0] });
      }
      return trpcClient.crud.deleteMany.mutate({ model, ids });
    },
    onSuccess: () => {
      queryClient.invalidateQueries(modelFilter);
    },
  });
}

/** A confirmed Bulk Update carries back its review. */
export type CrudBulkInput = ${BulkRequest} & { reviewed: ${BulkReviewed} };

/** The read-only review of a bulk change. Nothing is written. */
export function useCrudBulkPreview(model: string) {
  const trpcClient = ${useTRPCClient}();
  return ${useMutation}({
    mutationFn: async (request: ${BulkRequest}) => (await trpcClient.crud.bulkPreview.mutate({ model, ...request })) as ${BulkPreviewResult},
  });
}

/** Commits a reviewed bulk change, all or nothing; the list refreshes after an update. */
export function useCrudBulkUpdate(model: string) {
  const trpcClient = ${useTRPCClient}();
  const queryClient = ${useQueryClient}();
  const modelFilter = useCrudModelFilter(model);
  return ${useMutation}({
    mutationFn: async (request: CrudBulkInput) => (await trpcClient.crud.bulkUpdate.mutate({ model, ...request })) as ${BulkCommitResult},
    onSuccess: (result) => {
      if (result.status === "updated") queryClient.invalidateQueries(modelFilter);
    },
  });
}
`.toString({ prefix: '"use client";' });

export default writeTrpcUseCrudHook;
