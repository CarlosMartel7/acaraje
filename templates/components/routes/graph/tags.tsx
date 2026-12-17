import { code } from "ts-poet";

export default function writeGraphTags() {
  return code`
import { useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

export function GraphTags({ label, children }: { label: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return <div className="flex min-w-0 items-start gap-2">
    <div id={id} role="group" aria-label={label}
      className={"flex min-w-0 flex-1 gap-2 pb-1 [&>button]:shrink-0 " + (expanded ? "flex-wrap" : "overflow-x-auto")}>
      {children}
    </div>
    <button type="button" aria-label={expanded ? "Collapse tags" : "Expand tags"} aria-expanded={expanded}
      aria-controls={id} className="grid size-9 shrink-0 place-items-center rounded-full border bg-card text-card-foreground hover:bg-muted"
      onClick={() => setExpanded(value => !value)}>
      <ChevronRight className={"size-4 transition-transform " + (expanded ? "rotate-90" : "")} />
    </button>
  </div>;
}
`.toString({prefix: '"use client";'});
}
