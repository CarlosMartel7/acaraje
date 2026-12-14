import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query");
const useTRPC = imp("useTRPC@@/lib/trpc/client");
const GraphRequest = imp("t:GraphRequest@@/lib/graph/contract");

export default function writeUseGraph() {
  return code`
export function useGraph(request: ${GraphRequest} | null) {
  const trpc = ${useTRPC}();
  return ${useQuery}(trpc.graph.read.queryOptions(request ?? { action: "list" }, { enabled: request !== null }));
}
`.toString({ prefix: '"use client";' });
}
