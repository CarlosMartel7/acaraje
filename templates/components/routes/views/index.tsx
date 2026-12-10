import { code, imp } from "ts-poet";

const Link = imp("Link=next/link")
const Eye = imp("Eye@lucide-react")
const Lock = imp("Lock@lucide-react")
const Card = imp("Card@@/components/ui/card")
const ViewsHeader = imp("ViewsHeader@@/components/routes/skeletons")
const ViewsSkeleton = imp("ViewsSkeleton@@/components/routes/skeletons")
const useViews = imp("useViews@@/query/hooks/use-views")
const viewHref = imp("viewHref@@/lib/views/paths")

/** The Database Views page: every view the last catalog read verified, each opening its read-only page. */
export const writeViewsContent = () => code`
/** A page-wide state in place of the list. */
function StateCard({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <${Card} className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <span className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
        <${Eye} className="h-5 w-5" />
      </span>
      <p className="text-sm font-semibold">{title}</p>
      {children && <p className="mt-1 max-w-md text-xs text-muted-foreground">{children}</p>}
    </${Card}>
  );
}

export function ReadOnlyBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
      <${Lock} className="h-3 w-3" />
      Read-only
    </span>
  );
}

function ViewsBody() {
  const { data, isLoading, error } = ${useViews}();
  if (isLoading) return null;
  if (error) return <StateCard title="Views couldn't be loaded">{error.message}</StateCard>;
  if (!data || data.status === "unavailable") {
    return <StateCard title="Views aren't available yet">{data?.reason ?? "The database catalog hasn't been read yet."}</StateCard>;
  }
  if (data.views === null) {
    const reason = data.unavailable.find((entry) => entry.section === "views")?.reason;
    return <StateCard title="Views couldn't be read">{reason ?? "The last catalog read couldn't list the views."}</StateCard>;
  }
  if (data.views.length === 0) {
    return (
      <StateCard title="No views installed">
        Create a view in the database, then run <code className="font-mono">npx acaraje update-schema</code> to add its page here.
      </StateCard>
    );
  }
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.views.map((view) => (
          <${Link} key={view.id} href={${viewHref}(view.id)} className="group">
            <${Card} className="h-full p-4 transition-colors group-hover:border-primary/40">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-mono text-sm font-semibold">{view.name}</p>
                  {view.schema !== null && <p className="truncate font-mono text-[11px] text-muted-foreground">{view.schema}</p>}
                </div>
                <ReadOnlyBadge />
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                {view.columns.length} {view.columns.length === 1 ? "column" : "columns"}
              </p>
            </${Card}>
          </${Link}>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">Verified against the database catalog at {new Date(data.verifiedAt).toLocaleString()}.</p>
    </div>
  );
}

export function ViewsContent() {
  const { isLoading } = ${useViews}();
  if (isLoading) return <${ViewsSkeleton} />;
  return (
    <div className="space-y-5 p-6">
      <${ViewsHeader} />
      <ViewsBody />
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeViewsContent;
