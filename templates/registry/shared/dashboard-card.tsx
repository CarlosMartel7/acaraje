import { registrySource } from "../source";

// The frame every dashboard piece shares: a title, an optional description and action, and a body
// that fills the remaining height: a chart grows into it, and content taller than the card (a long
// list or legend) scrolls inside it instead of overflowing the fixed-height grid cell.
export const writeDashboardCard = registrySource(`
import type { ReactNode } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface DashboardCardState {
  /** Shows a placeholder while the data loads. */
  loading?: boolean;
  /** Shows this message instead of the content when the data could not be loaded. */
  error?: string;
  /** Shows the empty message instead of the content when there is nothing to show. */
  empty?: boolean;
  emptyMessage?: string;
}

export interface DashboardCardProps extends DashboardCardState {
  title: string;
  description?: string;
  /** Content aligned with the title, such as a value or a control. */
  action?: ReactNode;
  className?: string;
  contentClassName?: string;
  children?: ReactNode;
}

export function DashboardCard({
  title,
  description,
  action,
  loading = false,
  error,
  empty = false,
  emptyMessage = "No data to show yet.",
  className,
  contentClassName,
  children,
}: DashboardCardProps) {
  return (
    <Card className={cn("flex h-full min-h-0 flex-col overflow-hidden", className)} aria-busy={loading || undefined}>
      <CardHeader className="flex-row items-start justify-between gap-4 space-y-0 pb-3">
        <div className="min-w-0 space-y-1.5">
          <CardTitle className="truncate">{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </CardHeader>
      <CardContent className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto", contentClassName)}>
        {loading ? (
          <Skeleton className="min-h-16 flex-1" />
        ) : error ? (
          <CardMessage tone="error">{error}</CardMessage>
        ) : empty ? (
          <CardMessage>{emptyMessage}</CardMessage>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  );
}

function CardMessage({ tone = "muted", children }: { tone?: "muted" | "error"; children: ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex min-h-16 flex-1 items-center justify-center rounded-lg border border-dashed border-border p-4 text-center text-sm",
        tone === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {children}
    </div>
  );
}
`);

export default writeDashboardCard;
