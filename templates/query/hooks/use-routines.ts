import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query")
const apiGet = imp("apiGet@@/lib/query/api")
const queryKeys = imp("queryKeys@@/lib/query/keys")

export const writeUseRoutinesHook = () => code`
/** Every published routine, without definitions. */
export function useRoutines() {
  return ${useQuery}({
    queryKey: ${queryKeys}.routines.list,
    queryFn: () => ${apiGet}<Routines.ListData>("/api/routines"),
  });
}

/** One routine with its definition; idle until a routine is selected. */
export function useRoutine(id: string | null) {
  return ${useQuery}({
    queryKey: ${queryKeys}.routines.detail(id ?? ""),
    queryFn: () => ${apiGet}<Routines.Detail>(\`/api/routines/\${encodeURIComponent(id!)}\`),
    enabled: id !== null,
  });
}
`.toString({ prefix: '"use client";' });

export default writeUseRoutinesHook;
