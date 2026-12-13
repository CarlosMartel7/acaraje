import { code, imp } from "ts-poet";

const ReactFlow = imp("ReactFlow@@xyflow/react");
const ReactFlowProvider = imp("ReactFlowProvider@@xyflow/react");
const Background = imp("Background@@xyflow/react");
const Controls = imp("Controls@@xyflow/react");
const Handle = imp("Handle@@xyflow/react");
const Position = imp("Position@@xyflow/react");
const MarkerType = imp("MarkerType@@xyflow/react");
const useReactFlow = imp("useReactFlow@@xyflow/react");
const useNodesInitialized = imp("useNodesInitialized@@xyflow/react");
const FlowNode = imp("t:Node:FlowNode@@xyflow/react");
const FlowEdge = imp("t:Edge:FlowEdge@@xyflow/react");
const NodeChange = imp("t:NodeChange@@xyflow/react");
const NodeProps = imp("t:NodeProps@@xyflow/react");
const NodeTypes = imp("t:NodeTypes@@xyflow/react");
const useMemo = imp("useMemo@react");
const useLayoutEffect = imp("useLayoutEffect@react");
const useRef = imp("useRef@react");
const Button = imp("Button@@/components/ui/button");
const GraphNode = imp("t:GraphNode@@/lib/graph/contract");
const GraphEdge = imp("t:GraphEdge@@/lib/graph/contract");
const graphLayout = imp("graphLayout@@/lib/graph/layout");
const edgeId = imp("edgeId@@/lib/graph/layout");
const GraphHighlights = imp("t:GraphHighlights@@/lib/graph/explore");
const NODE_WIDTH = imp("NODE_WIDTH@@/lib/graph/layout");
const NODE_HEIGHT = imp("NODE_HEIGHT@@/lib/graph/layout");

export default function writeGraphCanvas() {
  return code`
import "@xyflow/react/dist/style.css";

type RecordCard = ${FlowNode}<{ record: ${GraphNode} }, "record">;
type ColumnHeading = ${FlowNode}<{ label: string }, "column">;
type CanvasNode = RecordCard | ColumnHeading;

const recordNodeId = (id: string) => "record:" + encodeURIComponent(id);

function RecordNode({ data, selected }: ${NodeProps}<RecordCard>) {
  return (
    <div className={"flex h-full w-full items-center gap-3 rounded-lg border bg-card px-4 text-card-foreground shadow-sm " +
      (selected ? "border-primary ring-2 ring-primary/30" : "border-border")}>
      <${Handle} type="target" position={${Position}.Left} className="!pointer-events-none !h-2 !w-2 !border-0 !bg-muted-foreground" />
      <span aria-hidden="true" className="h-8 w-1 shrink-0 rounded-full bg-primary/70" />
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold" title={data.record.title}>{data.record.title}</span>
        <span className="block truncate text-xs text-muted-foreground">{data.record.id}</span>
      </span>
      <${Handle} type="source" position={${Position}.Right} className="!pointer-events-none !h-2 !w-2 !border-0 !bg-muted-foreground" />
    </div>
  );
}

function ColumnNode({ data }: ${NodeProps}<ColumnHeading>) {
  return <div className="truncate border-b border-border px-1 pb-2 text-sm font-semibold text-muted-foreground" title={data.label}>{data.label}</div>;
}

const nodeTypes: ${NodeTypes} = { record: RecordNode, column: ColumnNode };
type Props = {
  nodes: ${GraphNode}[]; edges: ${GraphEdge}[]; groupedColumns: boolean;
  selected: string | null; center: number; paths: ${GraphHighlights} | null; onSelect: (id: string) => void;
};

function Diagram({ nodes, edges, groupedColumns, selected, center, paths, onSelect }: Props) {
  const { fitView, getZoom, setCenter } = ${useReactFlow}();
  const initialized = ${useNodesInitialized}();
  const centered = ${useRef}(0);
  const { positions, headings } = ${useMemo}(() => ${graphLayout}(nodes, edges, groupedColumns), [nodes, edges, groupedColumns]);
  const previous = ${useRef}({ positions, offset: { x: 0, y: 0 } });
  const offset = ${useMemo}(() => {
    const prior = previous.current;
    if (prior.positions === positions || selected === null) return prior.offset;
    const before = prior.positions.get(selected);
    const after = positions.get(selected);
    if (!before || !after) return prior.offset;
    return { x: prior.offset.x + before.x - after.x, y: prior.offset.y + before.y - after.y };
  }, [positions, selected]);
  ${useLayoutEffect}(() => {
    previous.current = { positions, offset };
    const point = selected === null ? undefined : positions.get(selected);
    if (!initialized || !point || center <= centered.current) return;
    centered.current = center;
    void setCenter(point.x + offset.x + ${NODE_WIDTH} / 2, point.y + offset.y + ${NODE_HEIGHT} / 2,
      { zoom: getZoom(), duration: 250 });
  }, [center, getZoom, initialized, offset, positions, selected, setCenter]);
  const flowNodes = ${useMemo}((): CanvasNode[] => [
    ...headings.map((heading, i): ColumnHeading => ({
      id: "column:" + i, type: "column",
      position: { x: heading.position.x + offset.x, y: heading.position.y + offset.y }, data: { label: heading.label },
      width: ${NODE_WIDTH}, draggable: false, selectable: false, focusable: false,
    })),
    ...nodes.map((record): RecordCard => {
      const point = positions.get(record.id) ?? { x: 0, y: 0 };
      return {
        id: recordNodeId(record.id), type: "record", position: { x: point.x + offset.x, y: point.y + offset.y },
        data: { record }, width: ${NODE_WIDTH}, height: ${NODE_HEIGHT}, ariaLabel: record.title,
        selected: selected === record.id,
      };
    }),
  ], [headings, nodes, offset, positions, selected]);
  const flowEdges = ${useMemo}((): ${FlowEdge}[] => edges.map((edge) => {
    const id = ${edgeId}(edge);
    const incoming = paths?.incoming.has(id);
    const outgoing = paths?.outgoing.has(id);
    const color = incoming ? "#8b5cf6" : outgoing ? "#0d9488" : undefined;
    return {
      id, source: recordNodeId(edge.source), target: recordNodeId(edge.target),
      type: "smoothstep", focusable: false, selectable: false,
      markerEnd: { type: ${MarkerType}.ArrowClosed, width: 15, height: 15, color },
      ariaLabel: edge.outgoingLabel,
      style: { stroke: color, strokeWidth: color ? 3 : 1.5, opacity: paths && !color ? 0.24 : 1,
        strokeDasharray: incoming ? (outgoing ? "8 3 2 3" : "5 4") : undefined },
    };
  }), [edges, paths]);

  const selectRecord = (changes: ${NodeChange}<CanvasNode>[]) => {
    for (const change of changes) {
      if (change.type !== "select" || !change.selected) continue;
      const node = flowNodes.find(({ id }) => id === change.id);
      if (node?.type === "record") onSelect(node.data.record.id);
    }
  };

  return (
    <div className="relative h-[min(70vh,740px)] min-h-[380px] min-w-0 overflow-hidden rounded-xl border border-border bg-muted/25">
      <${ReactFlow}
        nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.16 }}
        onNodesChange={selectRecord}
        nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null}
        minZoom={0.08} maxZoom={2.5}
        proOptions={{ hideAttribution: true }}
      >
        <${Background} gap={18} size={1} color="var(--border)" />
        <${Controls} showInteractive={false} showFitView={false} />
      </${ReactFlow}>
      <${Button} type="button" size="sm" variant="outline" className="absolute right-3 top-3 z-10"
        onClick={() => void fitView({ padding: 0.16, duration: 250 })}>
        Recenter
      </${Button}>
    </div>
  );
}

export function GraphCanvas(props: Props) {
  return <${ReactFlowProvider}><Diagram {...props} /></${ReactFlowProvider}>;
}
`.toString({ prefix: '"use client";' });
}
