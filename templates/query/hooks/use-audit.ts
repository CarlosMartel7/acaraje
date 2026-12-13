import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query");
const useInfiniteQuery = imp("useInfiniteQuery@@tanstack/react-query");
const useQueryClient = imp("useQueryClient@@tanstack/react-query");
const keepPreviousData = imp("keepPreviousData@@tanstack/react-query");
const apiGet = imp("apiGet@@/lib/query/api");
const queryKeys = imp("queryKeys@@/lib/query/keys");
const AuditFilters = imp("t:AuditFilters@@/lib/audit/queries");
const AuditListResult = imp("t:AuditListResult@@/lib/audit/queries");
const AuditEventResult = imp("t:AuditEventResult@@/lib/audit/queries");
const AUDIT_RECORDS_PAGE = imp("AUDIT_RECORDS_PAGE@@/lib/audit/queries");
const RecordHistoryResult = imp("t:RecordHistoryResult@@/lib/audit/queries");
const useMutation = imp("useMutation@@tanstack/react-query");
const RestorePreview = imp("t:RestorePreview@@/lib/audit/restore");
const ReversalOutcome = imp("t:ReversalOutcome@@/lib/crud/reversals");

/** query/hooks/use-audit.ts (REST): Audit Logs' list, event detail, record history and Revert, from app/api/audit/**. */
export const writeUseAuditHook = () => code`
/** One page of events matching \`filters\`, starting after \`cursor\` (null: the newest). */
export function useAuditEvents(filters: ${AuditFilters}, cursor: number | null) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) if (value) params.set(name, String(value));
  if (cursor !== null) params.set("cursor", String(cursor));
  return ${useQuery}({
    queryKey: ${queryKeys}.audit.list({ ...filters, cursor }),
    queryFn: () => ${apiGet}<${AuditListResult}>("/api/audit?" + params.toString()),
    placeholderData: ${keepPreviousData},
  });
}

/** One event with a page of its records, starting at \`offset\`; idle while \`id\` is null. */
export function useAuditEvent(id: number | null, offset: number) {
  return ${useQuery}({
    queryKey: ${queryKeys}.audit.event(id, offset),
    queryFn: () => ${apiGet}<${AuditEventResult}>("/api/audit/" + id + "?offset=" + offset + "&limit=" + ${AUDIT_RECORDS_PAGE}),
    enabled: id !== null,
    placeholderData: ${keepPreviousData},
  });
}

/**
 * One record's history, a page per Load more. Never fresh for long: reopening the History tab
 * (which mounts this hook again) reads it again, so changes from other clients show up.
 */
export function useRecordHistory(model: string, id: string) {
  return ${useInfiniteQuery}({
    queryKey: ${queryKeys}.audit.history(model, id),
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ model, id });
      if (pageParam !== null) params.set("cursor", String(pageParam));
      return ${apiGet}<${RecordHistoryResult}>("/api/audit/history?" + params.toString());
    },
    initialPageParam: null as number | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 0,
  });
}

/**
 * The review of an edit's revert (lib/audit/restore.ts); idle while \`eventId\` is null. Never
 * cached: each review reads the record as it is now.
 */
export function useRestorePreview(model: string, id: string, eventId: number | null) {
  return ${useQuery}({
    queryKey: ["audit", "restore", model, id, eventId],
    queryFn: () => ${apiGet}<${RestorePreview}>("/api/audit/history/restore?" + new URLSearchParams({ model, id, event: String(eventId) }).toString()),
    enabled: eventId !== null,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
}

/**
 * Reverts a reviewed edit. A refusal rejects with the route's message and its \`reason\` (see
 * lib/crud/reversals.ts): "changed" means the record changed since the review. On success the
 * record, its model's lists and its history are read again.
 */
export function useRestoreEdit(model: string, id: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: async ({ eventId, version }: { eventId: number; version: string }) => {
      const res = await fetch("/api/audit/history/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, id, event: eventId, version }),
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data?.error ?? res.statusText), { reason: data?.reason as string | undefined });
      return data as ${ReversalOutcome};
    },
    onSuccess: (outcome) => {
      // The record as stored now, for the edit form; refetched with the rest.
      if (outcome.record) queryClient.setQueryData(${queryKeys}.crud.detail(model, id), outcome.record);
      void queryClient.invalidateQueries({ queryKey: ${queryKeys}.crud.all(model) });
      void queryClient.invalidateQueries({ queryKey: ${queryKeys}.audit.history(model, id) });
    },
  });
}

/** Marks a record's history stale, after the panel changed the record. */
export function useInvalidateRecordHistory() {
  const queryClient = ${useQueryClient}();
  return (model: string, id: string) => queryClient.invalidateQueries({ queryKey: ${queryKeys}.audit.history(model, id) });
}
`.toString({ prefix: '"use client";' });

export default writeUseAuditHook;
