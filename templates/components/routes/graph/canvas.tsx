import { code } from "ts-poet";

export default function writeGraphCanvas() {
  return code`
import "@xyflow/react/dist/style.css";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Background, BaseEdge, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider,
  ViewportPortal, useStore, useReactFlow, useConnection,
  type Edge, type EdgeProps, type Node, type NodeProps, type XYPosition } from "@xyflow/react";
import { Maximize, Minus, Plus, RotateCcw } from "lucide-react";
import type { GraphNode, GraphEdge, DialSector } from "@/lib/graph/contract";
import type { GraphHighlights } from "@/lib/graph/explore";
import { graphLayout, edgeId, NODE_WIDTH, NODE_HEIGHT } from "@/lib/graph/layout";
import { dialLayout, dialEdgePath, pointRadius } from "@/lib/graph/dial";
import { GraphTags } from "./tags";
import { DialGuides, radius } from "./dial";

type RecordCard = Node<{ record: GraphNode; color: string; dim: boolean; dial: boolean; labels: boolean }, "record">;
type ColumnHeading = Node<{ label: string }, "column">;
type CanvasNode = RecordCard | ColumnHeading;
const recordId = (id: string) => "record:" + encodeURIComponent(id);
const rawId = (id: string) => decodeURIComponent(id.slice(7));

function RecordNode({ data, selected }: NodeProps<RecordCard>) {
  const connecting = useConnection(state => state.inProgress);
  const { record, color, dial, dim, labels } = data;
  return <div title={record.title + " · #" + record.id}
    className={"group relative flex size-full items-center transition-opacity hover:opacity-100 " +
      (dim && !connecting ? "opacity-40 " : "") +
      (dial ? "justify-center rounded-full border-2 bg-card " :
        "gap-3 rounded-xl border border-foreground/20 bg-card pl-2 pr-6 text-card-foreground shadow-sm ") +
      (selected ? "ring-2 ring-foreground ring-offset-2 ring-offset-background " : "")}
    style={dial ? { borderColor: color, background: selected ? "hsl(var(--card))" : color } : undefined}>
    <Handle type="target" position={Position.Left} isConnectable={!dial}
      style={{ background: "transparent", border: 0, width: connecting ? "100%" : 6, height: "100%",
        left: connecting ? "50%" : 0, borderRadius: "inherit", zIndex: connecting ? 3 : 0 }}
      className={dial ? "invisible" : "valid:ring-2 valid:ring-primary"} />
    {dial ? <span className={"absolute top-full mt-1 whitespace-nowrap rounded bg-background/90 px-1 text-center text-base font-semibold text-foreground " +
      (!labels && !selected ? "hidden group-hover:block " : "")}>{record.title}</span> : <>
      <span className="h-5 w-1 shrink-0 rounded-full" style={{background: color}} />
      <span className="truncate text-sm font-semibold">{record.title}</span>
    </>}
    <Handle type="source" position={Position.Right} isConnectable={!dial} aria-label={dial ? undefined : "Drag from " + record.title + " to add a link"}
      style={{ width: 14, height: 14, background: color, right: dial ? -10 : 5, border: "2px solid hsl(var(--card))" }}
      className={dial ? "invisible" : "cursor-crosshair hover:ring-2 hover:ring-foreground"} />
  </div>;
}

function ColumnNode({ data }: NodeProps<ColumnHeading>) {
  return <div className="truncate pl-1 text-xs font-semibold uppercase tracking-widest text-muted-foreground" title={data.label}>{data.label}</div>;
}

function Curve({ sourceX: x, sourceY: y, targetX: u, targetY: v, markerEnd, style, data }: EdgeProps) {
  const bend = Math.min(190, Math.max(36, Math.abs(u-x) * .5));
  const lift = Math.abs(v-y) < 12 ? 12 : 0;
  const lane = Math.abs(v-y) < NODE_HEIGHT + 12 ? Math.min(y,v) - 36 : (y+v)/2;
  if (typeof data?.dialPath === "string") {
    return <BaseEdge path={data.dialPath} markerEnd={markerEnd} style={style} />;
  }
  const path = u <= x
    ? ["M",x,y,"C",x+54,y,x+54,lane,x,lane,"L",u,lane,"C",u-54,lane,u-54,v,u,v]
    : ["M",x,y,"C",x+bend,y-lift,u-bend,v-lift,u,v];
  return <BaseEdge path={path.join(" ")} markerEnd={markerEnd} style={style} />;
}

const nodeTypes = { record: RecordNode, column: ColumnNode };
const edgeTypes = { curve: Curve };

type Props = {
  children?: React.ReactNode;
  nodes: GraphNode[]; edges: GraphEdge[]; columnField?: string; sectors?: DialSector[];
  selected: string | null; center: number; paths: GraphHighlights | null;
  onSelect: (id: string) => void; onConnect: (source: string, target: string) => void;
  dial: boolean; sector?: string; onSector: (sector?: string) => void;
};

function Diagram({ children, nodes, edges, columnField, selected, center, paths, onSelect, onConnect, dial, sectors, sector, onSector }: Props) {
  const { fitView, fitBounds, setCenter, getZoom } = useReactFlow();
  const panelOnLeft = useStore(state => {
    if (selected === null || state.width < 720) return false;
    const node = state.nodeLookup.get(recordId(selected));
    if (!node) return false;
    const [left, , zoom] = state.transform;
    const right = left + (node.internals.positionAbsolute.x + (node.width ?? 0)) * zoom;
    return right > state.width - 370;
  });
  const initialized = useStore(state => !!state.panZoom);
  const centered = useRef(0);
  const [labels, setLabels] = useState(true);
  const [moved, setMoved] = useState(new Map<string, XYPosition>());
  // React Flow needs the measured dimensions even for cards with fixed CSS sizes.
  const [measured, setMeasured] = useState(new Map<string, {width: number; height: number}>());
  const radial = useMemo(() => dialLayout(nodes, sectors ?? []), [nodes, sectors]);
  const { positions, headings } = useMemo(() => {
    if (!dial) return graphLayout(nodes, edges, !!columnField);
    const positions = new Map<string, XYPosition>();
    for (const [id,p] of radial.positions) positions.set(id, {x: radius*p.x-pointRadius, y: -radius*p.y-pointRadius});
    return { positions, headings: [] };
  }, [nodes, edges, radial, columnField, dial]);
  const related = useMemo(() => new Set(edges.flatMap(edge =>
    paths?.incoming.has(edgeId(edge)) || paths?.outgoing.has(edgeId(edge)) ? [edge.source, edge.target] : [])), [edges, paths]);
  const flowNodes = useMemo((): CanvasNode[] => [
    ...headings.map((heading, i): ColumnHeading => ({
      id: "column:" + i, type: "column", position: heading.position, data: { label: (columnField ?? "") + " " + heading.label },
      width: NODE_WIDTH, measured: measured.get("column:" + i), draggable: false, selectable: false, focusable: false,
    })),
    ...nodes.map((record): RecordCard => {
      const point = radial.positions.get(record.id);
      const dim = selected !== null ? selected !== record.id && !related.has(record.id)
        : sector !== undefined && point?.sector !== sector;
      return {
        id: recordId(record.id), type: "record", position: moved.get(record.id) ?? positions.get(record.id)!,
        hidden: dial && selected !== null && dim,
        data: { record, dial, labels, dim, color: point?.sector ? point.color : "#8eb2ff" },
        width: dial ? pointRadius*2 : NODE_WIDTH, height: dial ? pointRadius*2 : NODE_HEIGHT, ariaLabel: record.title,
        measured: measured.get(recordId(record.id)), selected: selected === record.id, zIndex: dim ? 0 : 2,
      };
    }),
  ], [columnField, headings, nodes, radial, sector, selected, related, moved, measured, positions, dial, labels]);

  const flowEdges = useMemo((): Edge[] => edges.map((edge) => {
    const id = edgeId(edge);
    const incoming = paths?.incoming.has(id);
    const outgoing = paths?.outgoing.has(id);
    const color = outgoing ? "#ff6227" : incoming ? "hsl(var(--foreground))" : "hsl(var(--muted-foreground))";
    const from = radial.positions.get(edge.source);
    const to = radial.positions.get(edge.target);
    const dialPath = dial && from && to ? dialEdgePath(
      { x: radius*from.x, y: -radius*from.y }, { x: radius*to.x, y: -radius*to.y },
      selected === edge.source, selected === edge.target,
    ) : undefined;
    return {
      id, source: recordId(edge.source), target: recordId(edge.target), data: {dialPath},
      hidden: dial && selected !== null && !incoming && !outgoing,
      type: "curve", focusable: false, selectable: false,
      markerEnd: { type: MarkerType.ArrowClosed, width: dial ? 12 : 7, height: dial ? 12 : 7, color: outgoing ? "#ff6227" : incoming ? "#a1a1aa" : "#888888" },
      ariaLabel: edge.outgoingLabel,
      style: { stroke: color, strokeWidth: incoming || outgoing ? 2.6 : 1.7,
        opacity: incoming || outgoing ? 1 : paths ? .24 : .72, strokeDasharray: outgoing ? "7 5" : undefined },
    };
  }), [edges, paths, dial, radial, selected]);

  const columnHeight = Math.max(...flowNodes.map(node => node.position.y)) + NODE_HEIGHT + 20;
  const recenter = () => {
    if (!dial) return fitView({ padding: .18, duration: 200 });
    return fitBounds({ x:-560, y:-560, width:1120, height:1120 }, {padding:.06});
  };
  const dimensions = useStore(state => state.width + "x" + state.height);
  const framed = useRef("");
  useLayoutEffect(() => {
    if (!initialized) return;
    if (dimensions !== framed.current) {
      const first = !framed.current;
      framed.current = dimensions;
      if (dial) void fitBounds({ x:-560, y:-560, width:1120, height:1120 }, {padding:.06});
      else if (!first) void fitView({padding:.18, duration:180});
    }
    const point = selected === null ? undefined : moved.get(selected) ?? positions.get(selected);
    if (!point || center <= centered.current) return;
    centered.current = center;
    void setCenter(point.x + (dial ? pointRadius : NODE_WIDTH/2), point.y + (dial ? pointRadius : NODE_HEIGHT/2),
      {zoom: Math.max(getZoom(), .85), duration: 250});
  }, [center, dial, fitBounds, fitView, dimensions, getZoom, initialized, moved, positions, selected, setCenter]);

  return <div className="min-w-0 space-y-3">
    {dial && <div className="flex flex-wrap items-center gap-2 text-xs">
      <div className="min-w-0 flex-1 basis-64"><GraphTags label="Dial sectors">
      <button type="button" className="rounded-full border px-3 py-2 aria-pressed:bg-muted" aria-pressed={sector === undefined}
        onClick={() => { onSector(); void recenter(); }}>Overview</button>
      {radial.sectors.map(s => <button key={s.value} type="button" aria-pressed={s.value === sector}
        className="flex items-center gap-2 rounded-full border px-3 py-2 aria-pressed:border-primary aria-pressed:bg-primary/10"
        onClick={() => {
          onSector(s.value);
          void setCenter(280*Math.cos(s.angle), -280*Math.sin(s.angle), {zoom:1, duration:250});
        }}><span className="size-2 rounded-full" style={{ backgroundColor:s.color }} />{s.label}</button>)}
      </GraphTags></div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={labels} onChange={event => setLabels(event.target.checked)} />Show labels</label>
      <select aria-label="Inspect point" className="max-w-44 rounded-lg border bg-card p-2 text-card-foreground" value={selected ?? ""}
        onChange={event => onSelect(event.target.value)}>
        <option value="" disabled>Inspect point</option>
        {nodes.map(n => <option key={n.id} value={n.id}>{n.title} · {n.category || "Unclassified"} · {n.level || "No level"} · #{n.id}</option>)}
      </select>
    </div>}
    <div className="relative h-[80dvh] min-h-[28rem] overflow-hidden rounded-2xl border border-border bg-background">
      <ReactFlow<CanvasNode> nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        fitView={!dial} fitViewOptions={{ padding:.18 }} minZoom={.08} maxZoom={3}
        nodesDraggable={!dial} nodesConnectable={!dial} selectNodesOnDrag={false} deleteKeyCode={null} nodeDragThreshold={4}
        onNodesChange={changes => {
          const updates = new Map<string, XYPosition>();
          const sizes = new Map<string, {width: number; height: number}>();
          for (const change of changes) {
            if (change.type === "dimensions" && change.dimensions) sizes.set(change.id, change.dimensions);
            if (change.type === "position" && change.position && change.id.startsWith("record:")) {
              updates.set(rawId(change.id), change.position);
            }
          }
          if (sizes.size) setMeasured(previous => new Map([...previous, ...sizes]));
          if (updates.size) setMoved(previous => new Map([...previous, ...updates]));
        }}
        onKeyDown={event => {
          const id = (event.target as HTMLElement).closest(".react-flow__node")?.getAttribute("data-id");
          if (event.key === "Enter" && id?.startsWith("record:")) onSelect(rawId(id));
        }}
        onNodeClick={(_, node) => { if (node.type === "record") onSelect(node.data.record.id); }}
        isValidConnection={connection => connection.source !== connection.target}
        onConnect={dial ? undefined : connection => onConnect(rawId(connection.source), rawId(connection.target))}
        connectionLineStyle={{stroke:"#ff6227", strokeWidth:2.5, strokeDasharray:"6 4"}}
        proOptions={{hideAttribution:true}}>
        <Background gap={22} size={1.2} color="hsl(var(--foreground) / 0.15)" />
        {headings.length > 0 && <ViewportPortal>
          {headings.map(heading => <div key={heading.label} aria-hidden
            className="pointer-events-none absolute border-l border-dashed border-foreground/15"
            style={{left: heading.position.x - 14, top: 0, height: columnHeight}} />)}
        </ViewportPortal>}
        {dial && <ViewportPortal><DialGuides layout={radial} sector={sector} /></ViewportPortal>}
      </ReactFlow>
      {children && <div className={"absolute top-3 z-10 w-[min(21rem,calc(100%-1.5rem))] " + (panelOnLeft ? "left-3" : "right-3")}>
        {children}
      </div>}
      <div className={"absolute bottom-4 flex flex-col divide-y overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm " + (panelOnLeft ? "right-4" : "left-4")}>
        <ZoomButtons onFit={() => void recenter()} onReset={dial ? undefined : () => { setMoved(new Map()); requestAnimationFrame(() => void recenter()); }} />
      </div>
      <div className={"pointer-events-none absolute bottom-4 flex max-w-[75%] flex-wrap gap-4 rounded-xl border bg-card/95 px-3 py-2 text-xs text-card-foreground " + (panelOnLeft ? "left-4" : "right-4")}>
        <span className="flex items-center gap-2"><span className="w-5 border-t-2 border-foreground" />Incoming paths</span>
        <span className="flex items-center gap-2"><span className="w-5 border-t-2 border-dashed border-[#ff6227]" />Outgoing paths</span>
      </div>
    </div>
  </div>;
}

function ZoomButtons({onFit, onReset}: {onFit: () => void; onReset?: () => void}) {
  const {zoomIn, zoomOut} = useReactFlow();
  return <>{([
    ["Zoom in", Plus, () => void zoomIn()], ["Zoom out", Minus, () => void zoomOut()],
    ["Recenter", Maximize, onFit], ["Reset positions", RotateCcw, onReset],
  ] as const).map(([label, Icon, click]) => click &&
    <button key={label} type="button" className="grid size-9 place-items-center bg-card text-card-foreground hover:bg-muted"
      aria-label={label} title={label} onClick={click}><Icon size={16}/></button>)}</>;
}

export function GraphCanvas(props: Props) {
  return <ReactFlowProvider><Diagram {...props} /></ReactFlowProvider>;
}
`.toString({ prefix: '"use client";' });
}
