import { code, imp } from "ts-poet";

const useMutation = imp("useMutation@@tanstack/react-query");
const useQueryClient = imp("useQueryClient@@tanstack/react-query");
const GraphConnection = imp("t:GraphConnection@@/lib/graph/contract");
const apiMutate = imp("apiMutate@@/lib/query/api");
const useQuery = imp("useQuery@@tanstack/react-query");
const apiGet = imp("apiGet@@/lib/query/api");
const GraphRequest = imp("t:GraphRequest@@/lib/graph/contract");
const GraphResult = imp("t:GraphResult@@/lib/graph/contract");

export default function writeUseGraph() {
  return code`
export function useRefreshGraph() {
  const client = ${useQueryClient}();
  const queryKey = ["graph"];
  return () => client.invalidateQueries({ queryKey });
}

export function useConnectGraph() {
  const cache = ${useQueryClient}();
  const crud = ["crud"];

  return ${useMutation}({
    onSuccess: () => cache.invalidateQueries({ queryKey: crud }),
    mutationFn: (body: ${GraphConnection}) => ${apiMutate}<{ linked: boolean }>("/api/graph", { method: "POST", body }),
  });
}

export function useGraph(request: ${GraphRequest} | null, initialData?: ${GraphResult}) {
  return ${useQuery}({
    queryKey: ["graph", request],
    queryFn: () => {
      const query = new URLSearchParams();
      for (const [name, value] of Object.entries(request ?? {})) {
        if (value !== undefined) query.set(name, String(value));
      }
      return ${apiGet}<${GraphResult}>("/api/graph?" + query.toString());
    },
    initialData,
    enabled: request !== null,
  });
}
`.toString({ prefix: '"use client";' });
}
