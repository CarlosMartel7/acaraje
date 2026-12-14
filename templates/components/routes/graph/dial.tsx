import { code } from "ts-poet";

export default function writeDial() {
  return code`
import { useEffect, useMemo, useRef, useState } from "react";
import type Sigma from "sigma";
import type { DialSector, GraphNode, GraphEdge } from "@/lib/graph/contract";
import type { GraphHighlights } from "@/lib/graph/explore";
import { dialLayout } from "@/lib/graph/dial";
import { edgeId } from "@/lib/graph/layout";

type Props = {
  nodes: GraphNode[]; edges: GraphEdge[]; sectors: DialSector[];
  selected: string | null; paths: GraphHighlights | null; sector?: string;
  onSector: (value?: string) => void; onSelect: (id: string) => void; onTree: () => void;
};

function drawGuides(renderer: Sigma, canvas: HTMLCanvasElement, layout: ReturnType<typeof dialLayout>, props: Props) {
  const { width, height } = renderer.getDimensions();
  canvas.width = width * devicePixelRatio;
  canvas.height = height * devicePixelRatio;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(devicePixelRatio, devicePixelRatio);
  const pos = (x: number, y: number) => renderer.graphToViewport({ x, y });
  const origin = pos(0, 0);
  const radius = pos(1, 0).x - origin.x;
  ctx.font = "12px system-ui";
  ctx.fillStyle = getComputedStyle(canvas).color;
  ctx.textAlign = "center";
  ctx.strokeStyle = "#94a3b866";
  for (const ring of layout.rings) {
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, radius * ring.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillText(ring.label, origin.x, origin.y - radius * ring.radius - 4, 110);
  }
  for (const sector of layout.sectors) {
    const angle = -sector.angle;
    ctx.beginPath();
    ctx.moveTo(origin.x, origin.y);
    ctx.arc(origin.x, origin.y, radius * 1.06, angle - layout.step / 2, angle + layout.step / 2);
    ctx.closePath();
    ctx.stroke();
    ctx.save();
    ctx.fillStyle = sector.color;
    ctx.globalAlpha = props.sector === sector.value ? .15 : .045;
    ctx.fill();
    ctx.restore();
    if (layout.sectors.length <= 16) ctx.fillText(sector.label,
      origin.x + radius * 1.13 * Math.cos(angle), origin.y + radius * 1.13 * Math.sin(angle), 94);
  }
  for (const edge of props.edges) {
    const key = edgeId(edge);
    const incoming = props.paths?.incoming.has(key);
    const outgoing = props.paths?.outgoing.has(key);
    if (!incoming && !outgoing) continue;
    const a = renderer.graphToViewport(layout.positions.get(edge.source)!);
    const b = renderer.graphToViewport(layout.positions.get(edge.target)!);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineWidth = 2;
    if (outgoing) {
      ctx.setLineDash([]);
      ctx.strokeStyle = "#0d9488";
      ctx.stroke();
    }
    if (incoming) {
      ctx.setLineDash([6,4]);
      ctx.strokeStyle = "#8b5cf6";
      ctx.stroke();
    }
  }
}

function focusSector(renderer: Sigma, layout: ReturnType<typeof dialLayout>, sector?: string) {
  const target = layout.sectors.find(s => s.value === sector);
  renderer.getCamera().setState(target ? {
    x: .5 + .29 * Math.cos(target.angle), y: .5 + .29 * Math.sin(target.angle), ratio: .62,
  } : { x: .5, y: .5, ratio: 1 });
}

export function GraphDial(props: Props) {
  const { nodes, edges, sectors, sector, selected, onSector, onTree } = props;
  const layout = useMemo(() => dialLayout(nodes, sectors), [nodes, sectors]);
  const [failed, setFailed] = useState(false);
  const [labels, setLabels] = useState(true);
  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  const instance = useRef<Sigma | null>(null);
  const visible = useRef(true);
  const [keyboard, setKeyboard] = useState<string | null>(null);
  useEffect(() => {
    visible.current = labels;
    latest.current = props;
    instance.current?.refresh();
  }, [props, labels]);
  useEffect(() => {
    if (instance.current) focusSector(instance.current, layout, sector);
  }, [sector, layout]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let disposed = false;
    const fail = () => { if (!disposed) setFailed(true); };
    element.addEventListener("webglcontextlost", fail, true);
    Promise.all([import("sigma"), import("graphology")]).then(([{default: SigmaRenderer}, {MultiDirectedGraph}]) => {
      if (disposed) return;
      const graph = new MultiDirectedGraph();
      for (const node of nodes) {
        const point = layout.positions.get(node.id)!;
        graph.addNode(node.id, { ...point, label: node.title, size: 5 });
      }
      for (const edge of edges) graph.addEdgeWithKey(edgeId(edge), edge.source, edge.target, { color: "#94a3b855", size: 1 });
      let hovered: string | null = null;
      const renderer = new SigmaRenderer(graph, element, {
        defaultEdgeType: "arrow", stagePadding: 65, enableCameraRotation: false,
        labelRenderedSizeThreshold: 4, labelColor: { color: getComputedStyle(element).color },
        nodeReducer: (id, data) => {
          const active = latest.current.selected === id;
          const focused = latest.current.sector;
          const dim = focused !== undefined && data.sector !== focused && !active;
          return { ...data, size: active ? 9 : 5, color: dim ? "#94a3b855" : data.color,
            label: visible.current || active || hovered === id ? data.label : null, forceLabel: active || hovered === id, highlighted: active };
        },
      });
      instance.current = renderer;
      renderer.setCustomBBox({ x: [-1,1], y: [-1,1] });
      renderer.on("enterNode", ({node}) => { hovered = node; renderer.refresh(); });
      renderer.on("leaveNode", () => { hovered = null; renderer.refresh(); });
      renderer.on("clickNode", ({node}) => latest.current.onSelect(node));
      renderer.on("afterRender", () => {
        if (overlay.current) drawGuides(renderer, overlay.current, layout, latest.current);
      });
      focusSector(renderer, layout, latest.current.sector);
      renderer.refresh();
    }).catch(fail);
    return () => {
      disposed = true;
      element.removeEventListener("webglcontextlost", fail, true);
      instance.current?.kill();
      instance.current = null;
    };
  }, [layout, edges, nodes, failed]);

  if (failed) return <div role="alert" className="rounded-lg border p-4">
    Dial graphics are unavailable. <button className="underline" onClick={onTree}>Open in Tree</button>
  </div>;
  return <section aria-label="Dial" className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button type="button" className="rounded-md border px-3 py-1" onClick={() => {
        onSector(); instance.current?.getCamera().setState({ x: .5, y: .5, ratio: 1 });
      }}>Overview</button>
      {layout.sectors.map(s => <button type="button" key={s.value} aria-pressed={sector === s.value}
        className="flex items-center gap-2 rounded-md border px-2 py-1 aria-pressed:bg-accent" onClick={() => onSector(s.value)}>
        <span className="size-2.5 rounded-full" style={{ backgroundColor: s.color }} />{s.label}
      </button>)}
      <label className="flex items-center gap-2"><input type="checkbox" checked={labels}
        onChange={event => setLabels(event.target.checked)} />Show labels</label>
    </div>
    <div className="relative h-[min(68vh,780px)] min-h-96 overflow-hidden rounded-xl border bg-card">
      <div ref={host} className="absolute inset-0" />
      <canvas className="pointer-events-none absolute inset-0 h-full w-full" ref={overlay} aria-hidden="true" />
      {keyboard && <p className="absolute left-3 top-3 rounded bg-background px-2 py-1">{nodes.find(n => n.id === keyboard)?.title}</p>}
    </div>
    <label className="flex items-center gap-2 text-sm">Inspect point
      <select className="min-w-0 rounded border bg-background p-2" value={selected ?? ""}
        onFocus={event => setKeyboard(event.target.value)} onBlur={() => setKeyboard(null)}
        onChange={event => { setKeyboard(event.target.value); props.onSelect(event.target.value); }}>
        <option value="" disabled>Choose a record</option>
        {nodes.map(n => <option key={n.id} value={n.id}>{n.title} · {n.category || "Unclassified"} · {n.level || "No level"} · #{n.id}</option>)}
      </select>
    </label>
  </section>;
}
`.toString({prefix: '"use client";'});
}
