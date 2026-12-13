import { code, imp } from "ts-poet";

const ReactFlow = imp("ReactFlow@@xyflow/react");
const ReactFlowProvider = imp("ReactFlowProvider@@xyflow/react");
const Background = imp("Background@@xyflow/react");
const Controls = imp("Controls@@xyflow/react");
const Handle = imp("Handle@@xyflow/react");
const Position = imp("Position@@xyflow/react");
const MarkerType = imp("MarkerType@@xyflow/react");
const useReactFlow = imp("useReactFlow@@xyflow/react");
const FlowNode = imp("t:Node:FlowNode@@xyflow/react");
const FlowEdge = imp("t:Edge:FlowEdge@@xyflow/react");
const NodeProps = imp("t:NodeProps@@xyflow/react");
const NodeTypes = imp("t:NodeTypes@@xyflow/react");
const useMemo = imp("useMemo@react");
const Button = imp("Button@@/components/ui/button");
const GraphNode = imp("t:GraphNode@@/lib/graph/contract");
const GraphEdge = imp("t:GraphEdge@@/lib/graph/contract");
const graphLayout = imp("graphLayout@@/lib/graph/layout");
const edgeId = imp("edgeId@@/lib/graph/layout");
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
type Props = { nodes: ${GraphNode}[]; edges: ${GraphEdge}[]; groupedColumns: boolean };

function Diagram({ nodes, edges, groupedColumns }: Props) {
  const { fitView } = ${useReactFlow}();
  const { positions, headings } = ${useMemo}(() => ${graphLayout}(nodes, edges, groupedColumns), [nodes, edges, groupedColumns]);
  const flowNodes = ${useMemo}((): CanvasNode[] => [
    ...headings.map((heading, i): ColumnHeading => ({
      id: "column:" + i, type: "column", position: heading.position, data: { label: heading.label },
      width: ${NODE_WIDTH}, draggable: false, selectable: false, focusable: false,
    })),
    ...nodes.map((record): RecordCard => ({
      id: recordNodeId(record.id), type: "record", position: positions.get(record.id) ?? { x: 0, y: 0 },
      data: { record }, width: ${NODE_WIDTH}, height: ${NODE_HEIGHT}, ariaLabel: record.title,
    })),
  ], [headings, nodes, positions]);
  const flowEdges = ${useMemo}((): ${FlowEdge}[] => edges.map((edge) => ({
    id: ${edgeId}(edge), source: recordNodeId(edge.source), target: recordNodeId(edge.target),
    type: "smoothstep",
    focusable: false,
    selectable: false,
    markerEnd: { type: ${MarkerType}.ArrowClosed, width: 15, height: 15 },
    ariaLabel: edge.outgoingLabel,
    style: { strokeWidth: 1.5 },
  })), [edges]);

  return (
    <div className="relative h-[min(70vh,740px)] min-h-[380px] min-w-0 overflow-hidden rounded-xl border border-border bg-muted/25">
      <${ReactFlow}
        nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.16 }}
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
