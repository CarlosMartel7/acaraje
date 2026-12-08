import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query");
const keepPreviousData = imp("keepPreviousData@@tanstack/react-query");
const apiGet = imp("apiGet@@/lib/query/api");
const queryKeys = imp("queryKeys@@/lib/query/keys");
const AuditFilters = imp("t:AuditFilters@@/lib/audit/queries");
const AuditListResult = imp("t:AuditListResult@@/lib/audit/queries");
const AuditEventResult = imp("t:AuditEventResult@@/lib/audit/queries");
const AUDIT_RECORDS_PAGE = imp("AUDIT_RECORDS_PAGE@@/lib/audit/queries");

/** query/hooks/use-audit.ts (REST): Audit Logs' list and event detail, from app/api/audit/**. */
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
`.toString({ prefix: '"use client";' });

export default writeUseAuditHook;
