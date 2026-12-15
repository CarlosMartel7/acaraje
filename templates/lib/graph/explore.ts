import { code, imp } from "ts-poet";

const GraphPage = imp("t:GraphPage@@/lib/graph/contract");
const GraphEdge = imp("t:GraphEdge@@/lib/graph/contract");
const GraphOption = imp("t:GraphOption@@/lib/graph/contract");
const edgeId = imp("edgeId@@/lib/graph/layout");

export default function writeGraphExplore() {
  return code`
type Loaded = Pick<${GraphPage}, "nodes" | "edges" | "partial">;

/** Keep the current window while there is room. When selecting a new record at the ceiling, use its neighborhood as the new window. */
export function mergeGraph(current: Loaded, response: Loaded, focus: string, limits: ${GraphOption}["limits"]): Loaded {
  const reset = current.nodes.length >= limits.nodes && !current.nodes.some((node) => node.id === focus);
  const nodes = new Map((reset ? [] : current.nodes).map((node) => [node.id, node]));
  let partial = current.partial || response.partial || reset;
  for (const node of response.nodes) {
    if (!nodes.has(node.id) && nodes.size >= limits.nodes) {
      partial = true;
      continue;
    }
    nodes.set(node.id, node);
  }
  const edges = new Map<string, ${GraphEdge}>();
  for (const edge of [...(reset ? [] : current.edges), ...response.edges]) {
    const key = ${edgeId}(edge);
    if (edges.has(key) || !nodes.has(edge.source) || !nodes.has(edge.target)) continue;
    if (edges.size >= limits.edges) {
      partial = true;
      continue;
    }
    edges.set(key, edge);
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()], partial };
}

/** Keep the sector sample and reserve one point for an off-sample selection. */
export function keepDialSelection(sample: Loaded, neighborhood: Loaded, id: string, limits: ${GraphOption}["limits"]): Loaded {
  if (sample.nodes.some((node) => node.id === id)) return sample;
  const selected = neighborhood.nodes.find((node) => node.id === id);
  if (!selected) return sample;
  const nodes = sample.nodes.slice(0, limits.nodes - 1);
  return mergeGraph({ ...sample, nodes: [...nodes, selected], partial: sample.partial || nodes.length < sample.nodes.length },
    { ...neighborhood, nodes: [] }, id, limits);
}

function trace(edges: ${GraphEdge}[], root: string, depth: number, incoming: boolean) {
  const adjacency = new Map<string, ${GraphEdge}[]>();
  for (const edge of edges) {
    const key = incoming ? edge.target : edge.source;
    const connected = adjacency.get(key);
    if (connected) connected.push(edge);
    else adjacency.set(key, [edge]);
  }
  const visited = new Set([root]);
  const paths = new Set<string>();
  let pending = [root];
  for (let level = 0; level < depth && pending.length; level += 1) {
    const next: string[] = [];
    for (const id of pending) {
      for (const edge of adjacency.get(id) ?? []) {
        // A repeat can close a cycle. Keep the edge without queuing its endpoint again.
        paths.add(${edgeId}(edge));
        const peer = incoming ? edge.source : edge.target;
        if (visited.has(peer)) continue;
        visited.add(peer);
        next.push(peer);
      }
    }
    pending = next;
  }
  return { paths, partial: pending.some((id) => adjacency.get(id)?.some((edge) => !paths.has(${edgeId}(edge)))) };
}

export function highlightGraph(edges: ${GraphEdge}[], id: string, depth: number) {
  const incoming = trace(edges, id, depth, true);
  const outgoing = trace(edges, id, depth, false);
  return { incoming: incoming.paths, outgoing: outgoing.paths, partial: incoming.partial || outgoing.partial };
}

export type GraphHighlights = ReturnType<typeof highlightGraph>;
`;
}
