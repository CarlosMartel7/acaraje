import { code } from "ts-poet";

export default function writeGraphSkeleton() {
  return code`
import { Skeleton } from "@/components/ui/skeleton";

export function GraphSkeleton({ header = true }: { header?: boolean }) {
  return <div role="status" aria-label="Loading graph" aria-busy="true"
    className={"flex min-w-0 flex-col gap-4 " + (header ? "p-3 sm:p-4" : "")}>
    {header && <div className="flex items-center justify-between gap-6">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-12 w-48" />
    </div>}
    <div className="flex gap-2 overflow-hidden">
      {Array.from({length: 7}, (_, i) => <Skeleton key={i} className="h-9 w-32 shrink-0 rounded-full" />)}
    </div>
    <div className="flex justify-between gap-6">
      <Skeleton className="h-11 w-36" /><Skeleton className="h-11 w-28" /><Skeleton className="h-11 w-56" />
    </div>
    <Skeleton className="h-4 w-56" />
    <div className="flex h-[80dvh] min-h-[28rem] items-center justify-around gap-4 overflow-hidden rounded-2xl border p-6">
      {[2, 4, 3, 2].map((count,i) => <div key={i} className="grid w-48 gap-6">
        {Array.from({length: count}, (_,j) => <Skeleton className="h-11 rounded-xl" key={j} />)}
      </div>)}
    </div>
  </div>;
}
`;
}
