import { code, imp } from "ts-poet";

const useQuery = imp("useQuery@@tanstack/react-query");
const apiGet = imp("apiGet@@/lib/query/api");
const GraphRequest = imp("t:GraphRequest@@/lib/graph/contract");
const GraphResult = imp("t:GraphResult@@/lib/graph/contract");

export default function writeUseGraph() {
  return code`
export function useGraph(request: ${GraphRequest} | null) {
  return ${useQuery}({
    queryKey: ["graph", request],
    queryFn: () => {
      const query = new URLSearchParams();
      for (const [name, value] of Object.entries(request ?? {})) {
        if (value !== undefined) query.set(name, String(value));
      }
      return ${apiGet}<${GraphResult}>("/api/graph?" + query.toString());
    },
    enabled: request !== null,
  });
}
`.toString({ prefix: '"use client";' });
}
