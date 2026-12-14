import { code } from "ts-poet";

export default function writeDialLayout() {
  return code`
import type { DialSector, GraphNode } from "@/lib/graph/contract";

const compare = new Intl.Collator("en", { numeric: true });
function ordered(values: string[]) {
  return [...new Set(values)].sort((a, b) => !a ? 1 : !b ? -1 : compare.compare(a, b) || a.localeCompare(b));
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
  const categories = ordered(nodes.map(n => n.category ?? ""));
  const overrides = new Map(config.map(s => [s.value, s.color]));
  const values = [...config.map(s => s.value).filter(v => categories.includes(v)), ...categories.filter(v => !overrides.has(v))];
  const step = 2 * Math.PI / values.length;
  const rings = levels.map((level, i) => ({ label: level || "No level", radius: (i + 2) / (levels.length + 1) }));
  const sectors = values.map((value, i) => ({
    value, label: value || "Unclassified", color: overrides.get(value) ?? defaultColor(value),
    angle: Math.PI / 2 - step * (i + .5),
  }));
  const positions = new Map<string, { x: number; y: number; color: string; sector: string }>();
  const cells = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    const key = JSON.stringify([node.category ?? "", node.level ?? ""]);
    const cell = cells.get(key) ?? [];
    cell.push(node);
    cells.set(key, cell);
  }
  for (const cell of cells.values()) {
    const sector = sectors[values.indexOf(cell[0].category ?? "")];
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
