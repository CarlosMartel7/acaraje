import { registrySource } from "../source";

export const writeChangeIndicator = registrySource(`
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";

import { cn } from "@/lib/utils";
import { formatChange } from "../lib/format";

export interface ChangeIndicatorProps {
  /** Relative change in percent: 4.2 means +4.2%. */
  change: number;
  /** What the change compares against, e.g. "vs. last term". */
  label?: string;
  /** Set when a decrease is the good outcome (e.g. absences), to color it as positive. */
  invert?: boolean;
  className?: string;
}

export function ChangeIndicator({ change, label, invert = false, className }: ChangeIndicatorProps) {
  const direction = change > 0 ? "up" : change < 0 ? "down" : "flat";
  const positive = direction === "flat" ? undefined : (direction === "up") !== invert;
  const Icon = direction === "up" ? ArrowUpRight : direction === "down" ? ArrowDownRight : Minus;
  const text = formatChange(change);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs font-medium",
        positive === undefined ? "text-muted-foreground" : positive ? "text-success" : "text-destructive",
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      <span>{text}</span>
      {label ? <span className="font-normal text-muted-foreground">{label}</span> : null}
    </span>
  );
}
`);

export default writeChangeIndicator;
