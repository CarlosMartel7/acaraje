import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query")
const useMutation = imp("useMutation@@tanstack/react-query")
const apiGet = imp("apiGet@@/lib/query/api")
const apiMutate = imp("apiMutate@@/lib/query/api")
const queryKeys = imp("queryKeys@@/lib/query/keys")

export const writeUseTriggersHook = () => code`
/** The installed triggers one page lists (no SQL), from the last verified catalog. */
export function useTriggers(scope: Triggers.Scope) {
  return ${useQuery}({
    queryKey: ${queryKeys}.triggers.list(scope),
    queryFn: () => ${apiGet}<Triggers.TriggerList>(\`/api/triggers?scope=\${scope}\`),
  });
}

/** One trigger with its SQL, fetched only once it is selected. */
export function useTriggerDetail(id: string | null) {
  return ${useQuery}({
    queryKey: ${queryKeys}.triggers.detail(id ?? ""),
    queryFn: () => ${apiGet}<Triggers.InstalledTrigger>(\`/api/triggers/detail?id=\${encodeURIComponent(id ?? "")}\`),
    enabled: !!id,
  });
}

export type TriggerProposalRequest = { input: Triggers.ProposalInput; save: boolean };

/** Reviews a trigger change (save: false) or saves it for the CLI (save: true). Local development only. */
export function useProposeTrigger() {
  return ${useMutation}({
    mutationFn: (request: TriggerProposalRequest) =>
      ${apiMutate}<Triggers.ProposalReview>("/api/triggers/proposal", { method: "POST", body: request }),
  });
}
`.toString({ prefix: '"use client";' });

export default writeUseTriggersHook;
