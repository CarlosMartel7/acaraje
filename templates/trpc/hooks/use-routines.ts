import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query")
const useTRPC = imp("useTRPC@@/lib/trpc/client")

// tRPC flavor of templates/query/hooks/use-routines.ts — same exports, same return shapes.
export const writeTrpcUseRoutinesHook = () => code`
export function useRoutines() {
  const trpc = ${useTRPC}();
  return ${useQuery}(trpc.routines.list.queryOptions());
}

export function useRoutine(id: string | null) {
  const trpc = ${useTRPC}();
  return ${useQuery}({ ...trpc.routines.get.queryOptions({ id: id ?? "" }), enabled: id !== null });
}
`.toString({ prefix: '"use client";' });

export default writeTrpcUseRoutinesHook;
