import { code, imp } from "ts-poet";

const Graph = imp("Graph@@dagrejs/dagre");
const layout = imp("layout@@dagrejs/dagre");
const GraphNode = imp("t:GraphNode@@/lib/graph/contract");
const GraphEdge = imp("t:GraphEdge@@/lib/graph/contract");

export default function writeGraphLayout() {
  return code`
export type Point = { x: number; y: number };
export const NODE_WIDTH = 188;
export const NODE_HEIGHT = 44;
const COLUMN_STEP = NODE_WIDTH + 104;
const ROW_STEP = NODE_HEIGHT + 24;
const columnOrder = new Intl.Collator("en", { numeric: true });

export function edgeId(edge: ${GraphEdge}): string {
  return JSON.stringify([edge.source, edge.target, edge.relation]);
}

export function graphLayout(nodes: ${GraphNode}[], edges: ${GraphEdge}[], groupedColumns: boolean) {
  const positions = new Map<string, Point>();
  const headings: { label: string; position: Point }[] = [];
  if (groupedColumns) {
    const columns = new Map<string, ${GraphNode}[]>();
    for (const node of nodes) {
      const column = node.column ?? "Unassigned";
      const group = columns.get(column);
      if (group) group.push(node);
      else columns.set(column, [node]);
    }
    for (const [index, label] of [...columns.keys()].sort(columnOrder.compare).entries()) {
      const x = index * COLUMN_STEP;
      headings.push({ label, position: { x, y: 0 } });
      columns.get(label)!.forEach((node, row) => positions.set(node.id, { x, y: 54 + row * ROW_STEP }));
    }
    return { positions, headings };
  }

  const graph = new ${Graph}();
  graph.setGraph({ rankdir: "LR", nodesep: 36, ranksep: 104, marginx: 0, marginy: 0 });
  graph.setDefaultEdgeLabel(() => ({}));
  const connected = new Set(edges.filter((edge) => edge.source !== edge.target).flatMap((edge) => [edge.source, edge.target]));
  for (const node of nodes) {
    if (connected.has(node.id)) graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const edge of edges) {
    if (edge.source !== edge.target && graph.hasNode(edge.source) && graph.hasNode(edge.target)) graph.setEdge(edge.source, edge.target);
  }
  if (graph.nodeCount()) ${layout}(graph);

  let bottom = 0;
  for (const node of nodes) {
    if (!graph.hasNode(node.id)) continue;
    const { x, y } = graph.node(node.id);
    const position = { x: x - NODE_WIDTH / 2, y: y - NODE_HEIGHT / 2 };
    positions.set(node.id, position);
    bottom = Math.max(bottom, position.y + ROW_STEP);
  }
  nodes.filter((node) => !positions.has(node.id)).forEach((node, i) => {
    positions.set(node.id, { x: (i % 4) * COLUMN_STEP, y: bottom + Math.floor(i / 4) * ROW_STEP });
  });
  return { positions, headings };
}
`;
}
