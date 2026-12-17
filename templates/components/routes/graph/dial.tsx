import { code } from "ts-poet";

export default function writeDial() {
  return code`
import type { dialLayout } from "@/lib/graph/dial";

export const radius = 465;
type Layout = ReturnType<typeof dialLayout>;

export function DialGuides({ layout, sector }: {layout: Layout; sector?: string}) {
  const point = (angle: number, r: number) => [Math.cos(angle) * r, -Math.sin(angle) * r];
  const rim = radius + 34;
  return <svg aria-hidden className="pointer-events-none absolute overflow-visible text-muted-foreground" width={1} height={1}>
    {layout.sectors.map(s => {
      const start = point(s.angle + layout.step / 2, rim);
      const end = point(s.angle - layout.step / 2, rim);
      const [x,y] = point(s.angle, rim + 29);
      return <g key={s.value}>
        {layout.sectors.length === 1 ? <circle r={rim} fill={s.color} opacity=".05" /> :
          <path d={"M0 0 L" + start.join(" ") + " A" + rim + " " + rim + " 0 0 1 " + end.join(" ") + " Z"}
            fill={s.color} fillOpacity={sector === s.value ? .14 : .055} stroke="currentColor" strokeOpacity=".3" strokeDasharray="4 7" />}
        {layout.sectors.length <= 16 && <text x={x} y={y} textAnchor="middle" fill={s.color}
          fontSize={14} fontWeight={700} letterSpacing={2}>{s.label.slice(0,24).toUpperCase()}</text>}
      </g>;
    })}
    {layout.rings.map(r => <g key={r.radius}>
      <circle r={r.radius * radius} stroke="currentColor" strokeOpacity=".18" fill="none" />
      <text y={-r.radius * radius - 5} textAnchor="middle" fill="currentColor" fontSize={11}>{r.label}</text>
    </g>)}
    <circle r={rim} stroke="#ff6227" strokeOpacity=".8" fill="none" strokeWidth={1.6} />
    {Array.from({length: 72}, (_, i) => <line key={i} transform={"rotate(" + i * 5 + ")"}
      x1={rim} x2={rim - (i % 6 ? 7 : 15)} stroke="currentColor" strokeOpacity=".6" />)}
  </svg>;
}
`.toString({prefix: '"use client";'});
}
