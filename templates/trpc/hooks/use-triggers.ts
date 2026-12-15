import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query")
const useMutation = imp("useMutation@@tanstack/react-query")
const useTRPC = imp("useTRPC@@/lib/trpc/client")

// tRPC flavor of templates/query/hooks/use-triggers.ts — same exports, same return shapes.
export const writeTrpcUseTriggersHook = () => code`
export function useTriggers(scope: Triggers.Scope) {
  const trpc = ${useTRPC}();
  return ${useQuery}(trpc.triggers.list.queryOptions({ scope }));
}

export function useTriggerDetail(id: string | null) {
  const trpc = ${useTRPC}();
  return ${useQuery}(trpc.triggers.detail.queryOptions({ id: id ?? "" }, { enabled: !!id }));
}

export function useAuditCapture() {
  const trpc = ${useTRPC}();
  return ${useQuery}(trpc.triggers.audit.queryOptions());
}

export type TriggerProposalRequest = { input: Triggers.ProposalInput; save: boolean };

export function useProposeTrigger() {
  const trpc = ${useTRPC}();
  return ${useMutation}(trpc.triggers.propose.mutationOptions());
}
`.toString({ prefix: '"use client";' });

export default writeTrpcUseTriggersHook;
