import { code, imp } from "ts-poet";

const useMutation = imp("useMutation@@tanstack/react-query");
const useQueryClient = imp("useQueryClient@@tanstack/react-query");
const GraphConnection = imp("t:GraphConnection@@/lib/graph/contract");
const useTRPCClient = imp("useTRPCClient@@/lib/trpc/client");
const useQuery = imp("useQuery@@tanstack/react-query");
const useTRPC = imp("useTRPC@@/lib/trpc/client");
const GraphResult = imp("t:GraphResult@@/lib/graph/contract");
const GraphRequest = imp("t:GraphRequest@@/lib/graph/contract");

export default function writeUseGraph() {
  return code`
export function useRefreshGraph() {
  const client = ${useQueryClient}();
  const queryKey = ${useTRPC}().graph.pathKey();
  return () => client.invalidateQueries({ queryKey });
}

export function useConnectGraph() {
  const cache = ${useQueryClient}();
  const crud = ${useTRPC}().crud.pathKey();
  const client = ${useTRPCClient}();
  return ${useMutation}({
    onSuccess: () => cache.invalidateQueries({ queryKey: crud }),
    mutationFn: (body: ${GraphConnection}) => client.graph.connect.mutate(body),
  });
}

export function useGraph(request: ${GraphRequest} | null, initialData?: ${GraphResult}) {
  const trpc = ${useTRPC}();
  return ${useQuery}({
    ...trpc.graph.read.queryOptions(request ?? { action: "list" }, { enabled: request !== null }),
    initialData,
  });
}
`.toString({ prefix: '"use client";' });
}
