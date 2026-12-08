import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query");
const keepPreviousData = imp("keepPreviousData@@tanstack/react-query");
const useTRPC = imp("useTRPC@@/lib/trpc/client");
const AuditFilters = imp("t:AuditFilters@@/lib/audit/queries");
const AUDIT_RECORDS_PAGE = imp("AUDIT_RECORDS_PAGE@@/lib/audit/queries");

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
`.toString({ prefix: '"use client";' });

export default writeTrpcUseAuditHook;
