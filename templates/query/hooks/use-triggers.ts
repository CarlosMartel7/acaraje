import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query")
const apiGet = imp("apiGet@@/lib/query/api")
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
`.toString({ prefix: '"use client";' });

export default writeUseTriggersHook;
