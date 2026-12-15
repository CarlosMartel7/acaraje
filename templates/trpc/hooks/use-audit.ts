import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query");
const useInfiniteQuery = imp("useInfiniteQuery@@tanstack/react-query");
const useQueryClient = imp("useQueryClient@@tanstack/react-query");
const keepPreviousData = imp("keepPreviousData@@tanstack/react-query");
const useTRPC = imp("useTRPC@@/lib/trpc/client");
const AuditFilters = imp("t:AuditFilters@@/lib/audit/queries");
const AUDIT_RECORDS_PAGE = imp("AUDIT_RECORDS_PAGE@@/lib/audit/queries");
const useMutation = imp("useMutation@@tanstack/react-query");
const useTRPCClient = imp("useTRPCClient@@/lib/trpc/client");
const RestorePreview = imp("t:RestorePreview@@/lib/audit/restore");
const ReversalOutcome = imp("t:ReversalOutcome@@/lib/crud/reversals");

// tRPC flavor of templates/query/hooks/use-audit.ts — same exports, same return shapes.
export const writeTrpcUseAuditHook = () => code`
/** One page of events matching \`filters\`, starting after \`cursor\` (null: the newest). */
export function useAuditEvents(filters: ${AuditFilters}, cursor: number | null) {
  const trpc = ${useTRPC}();
  const input = Object.fromEntries(Object.entries(filters).filter(([, value]) => value)) as ${AuditFilters};
  return ${useQuery}(trpc.audit.list.queryOptions({ ...input, ...(cursor !== null ? { cursor } : {}) }, { placeholderData: ${keepPreviousData} }));
}

/** One event with a page of its records, starting at \`offset\`; idle while \`id\` is null. */
export function useAuditEvent(id: number | null, offset: number) {
  const trpc = ${useTRPC}();
  return ${useQuery}(
    trpc.audit.event.queryOptions({ id: id ?? 0, offset, limit: ${AUDIT_RECORDS_PAGE} }, { enabled: id !== null, placeholderData: ${keepPreviousData} }),
  );
}

/**
 * One record's history, a page per Load more. Never fresh for long: reopening the History tab
 * (which mounts this hook again) reads it again, so changes from other clients show up.
 */
export function useRecordHistory(model: string, id: string) {
  const trpc = ${useTRPC}();
  return ${useInfiniteQuery}(
    trpc.audit.history.infiniteQueryOptions(
      { model, id },
      { getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined, staleTime: 0 },
    ),
  );
}

/**
 * The review of an edit's revert (lib/audit/restore.ts); idle while \`eventId\` is null. Never
 * cached: each review reads the record as it is now.
 */
export function useRestorePreview(model: string, id: string, eventId: number | null) {
  const trpc = ${useTRPC}();
  return ${useQuery}({
    ...trpc.audit.restorePreview.queryOptions({ model, id, event: eventId ?? 0 }, { enabled: eventId !== null, gcTime: 0, staleTime: 0, retry: false }),
    select: (data: unknown) => data as ${RestorePreview},
  });
}

/**
 * Reverts a reviewed edit. A refusal rejects with its message and its \`reason\` (see
 * lib/crud/reversals.ts): "changed" means the record changed since the review. On success the
 * record, its model's lists and its history are read again.
 */
export function useRestoreEdit(model: string, id: string) {
  const trpc = ${useTRPC}();
  const trpcClient = ${useTRPCClient}();
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: async ({ eventId, version }: { eventId: number; version: string }) => {
      try {
        return (await trpcClient.audit.restore.mutate({ model, id, event: eventId, version })) as unknown as ${ReversalOutcome};
      } catch (err) {
        const reason = (err as { data?: { reason?: unknown } } | null)?.data?.reason;
        throw Object.assign(err instanceof Error ? err : new Error(String(err)), { reason: typeof reason === "string" ? reason : undefined });
      }
    },
    onSuccess: (outcome) => {
      // The record as stored now, for the edit form; refetched with the rest.
      if (outcome.record) queryClient.setQueryData(trpc.crud.get.queryKey({ model, id }), outcome.record as Crud.RecordRow);
      void queryClient.invalidateQueries({
        ...trpc.crud.pathFilter(),
        predicate: (query: { queryKey: readonly unknown[] }) => (query.queryKey[1] as { input?: { model?: string } } | undefined)?.input?.model === model,
      });
      void queryClient.invalidateQueries({ queryKey: trpc.audit.history.infiniteQueryKey({ model, id }) });
    },
  });
}

/** Marks a record's history stale, after the panel changed the record. */
export function useInvalidateRecordHistory() {
  const trpc = ${useTRPC}();
  const queryClient = ${useQueryClient}();
  return (model: string, id: string) => queryClient.invalidateQueries({ queryKey: trpc.audit.history.infiniteQueryKey({ model, id }) });
}
`.toString({ prefix: '"use client";' });

export default writeTrpcUseAuditHook;
