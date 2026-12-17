import { code } from "ts-poet";

export default function writeDialLayout() {
  return code`
import type { DialSector, GraphNode } from "@/lib/graph/contract";

export const pointRadius = 9;

type Point = { x: number; y: number };

// A quadratic curve ends along the line from its control point to the target.
// Clip both ends along those tangents so the arrow points at the circle's center.
export function dialEdgePath(a: Point, b: Point, sourceSelected: boolean, targetSelected: boolean) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.hypot(dx, dy);
  const start = pointRadius + (sourceSelected ? 4 : 0);
  const end = pointRadius + (targetSelected ? 4 : 0);
  if (!distance) {
    const s = start / Math.SQRT2;
    const t = end / Math.SQRT2;
    return ["M", a.x-s, a.y-s, "C", a.x-40, a.y-40, b.x+40, b.y-40, b.x+t, b.y-t].join(" ");
  }
  const bend = Math.max(.16, 24 / distance - .5);
  const cx = (a.x + b.x)/2 + dy*bend;
  const cy = (a.y + b.y)/2 - dx*bend;
  const rim = (point: Point, radius: number) => {
    const scale = radius / Math.hypot(cx-point.x, cy-point.y);
    return [point.x + (cx-point.x)*scale, point.y + (cy-point.y)*scale];
  };
  return ["M", ...rim(a,start), "Q", cx, cy, ...rim(b,end)].join(" ");
}

const compare = new Intl.Collator("en", { numeric: true });
const compareLabels = (a: string, b: string) => Number(!a) - Number(!b) || compare.compare(a, b) || a.localeCompare(b);
const sectorOf = (node: GraphNode) => node.sectorKey ?? "";

function ordered(values: string[]) {
  return [...new Set(values)].sort(compareLabels);
}

function defaultColor(value: string) {
  if (!value) return "#94a3b8";
  let hash = 0;
  for (const char of value) hash = Math.imul(hash, 31) + char.charCodeAt(0) | 0;
  const palette = ["#4578de", "#f97343", "#26aa87", "#9865dc", "#d9a128", "#de5682", "#139cc5"];
  return palette[Math.abs(hash) % palette.length];
}

export function dialLayout(nodes: GraphNode[], config: DialSector[]) {
  const levels = ordered(nodes.map(n => n.level ?? ""));
  const labels = new Map(nodes.map(node => [sectorOf(node), node.category ?? ""]));
  const overrides = new Map(config.map((sector, order) => [sector.value, { order, color: sector.color }]));
  const values = [...labels.keys()].sort((a, b) => {
    const left = labels.get(a)!;
    const right = labels.get(b)!;
    return (overrides.get(left)?.order ?? config.length) - (overrides.get(right)?.order ?? config.length)
      || compareLabels(left, right) || a.localeCompare(b);
  });
  const labelCounts = new Map<string, number>();
  for (const label of labels.values()) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  const step = values.length ? 2 * Math.PI / values.length : 0;
  const rings = levels.map((level, i) => ({ label: level || "No level", radius: (i + 2) / (levels.length + 1) }));
  const sectors = values.map((value, i) => {
    const label = labels.get(value)!;
    const name = label || "Unclassified";
    return {
      value, label: labelCounts.get(label)! > 1 ? name + " · #" + value : name,
      color: overrides.get(label)?.color ?? defaultColor(label),
      angle: Math.PI / 2 - step * (i + .5),
    };
  });
  const positions = new Map<string, { x: number; y: number; color: string; sector: string }>();
  const cells = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    const key = JSON.stringify([sectorOf(node), node.level ?? ""]);
    const cell = cells.get(key) ?? [];
    cell.push(node);
    cells.set(key, cell);
  }
  for (const cell of cells.values()) {
    const sector = sectors[values.indexOf(sectorOf(cell[0]))];
    const ring = rings[levels.indexOf(cell[0].level ?? "")];
    cell.sort((a,b) => a.id.localeCompare(b.id)).forEach((node, i) => {
      const angle = sector.angle + step * (.5 - (i + .5) / cell.length);
      positions.set(node.id, {
        x: ring.radius * Math.cos(angle), y: ring.radius * Math.sin(angle),
        color: sector.color, sector: sector.value,
      });
    });
  }
  return { sectors, rings, positions, step };
}
`;
}
