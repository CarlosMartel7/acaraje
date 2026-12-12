import { code, imp } from "ts-poet";

const Link = imp("Link=next/link")
const Eye = imp("Eye@lucide-react")
const Lock = imp("Lock@lucide-react")
const Card = imp("Card@@/components/ui/card")
const ViewsHeader = imp("ViewsHeader@@/components/routes/skeletons")
const ViewsSkeleton = imp("ViewsSkeleton@@/components/routes/skeletons")
const useState = imp("useState@react")
const AlertCircle = imp("AlertCircle@lucide-react")
const Button = imp("Button@@/components/ui/button")
const notify = imp("notify@@/lib/notify")
const useViews = imp("useViews@@/query/hooks/use-views")
const useSetViewExposure = imp("useSetViewExposure@@/query/hooks/use-views")
const viewLabel = imp("viewLabel@@/lib/views/paths")
const viewHref = imp("viewHref@@/lib/views/paths")
const Plus = imp("Plus@lucide-react")
const ViewEditor = imp("ViewEditor@@/components/routes/views/editor")

/**
 * The Database Views page: every view the last catalog read verified whose page is shown, each
 * opening its read-only page. A local panel (next dev) also lists the removed pages, to restore them,
 * and opens the SQL manager to propose a new view (components/routes/views/editor.tsx).
 */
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

/** Removes a view's page from the panel or restores it, reporting the outcome in a toast. */
export function useViewExposureAction() {
  const setExposure = ${useSetViewExposure}();
  const [pending, setPending] = ${useState}<string | null>(null);
  const run = async (id: string, exposed: boolean, label: string) => {
    setPending(id);
    try {
      await ${notify}.track(setExposure.mutateAsync({ id, exposed }), {
        loading: exposed ? "Restoring the page of " + label + "…" : "Removing the page of " + label + "…",
        success: exposed ? "Restored the page of " + label : "Removed the page of " + label + " from the panel",
        error: (err) => ({
          title: exposed ? "Couldn't restore the page" : "Couldn't remove the page",
          description: err instanceof Error && err.message ? err.message : "Try again.",
        }),
      });
      return true;
    } catch {
      return false;
    } finally {
      setPending(null);
    }
  };
  return { run, pending };
}

/** A local panel's removed pages: restoring one changes acaraje.views.json, never the database. */
function RemovedPages({ removed }: { removed: { id: string; view: Views.Summary | null }[] }) {
  const { run, pending } = useViewExposureAction();
  return (
    <${Card} className="space-y-3 p-4">
      <div>
        <p className="text-sm font-semibold">Removed pages</p>
        <p className="text-xs text-muted-foreground">
          Hidden from the panel, its API and exports; the database views are kept. Saved in <code className="font-mono">acaraje.views.json</code>,
          which a deployed panel reads as it was built.
        </p>
      </div>
      <ul className="divide-y divide-border/50">
        {removed.map((entry) => {
          const label = entry.view ? ${viewLabel}(entry.view) : decodeURIComponent(entry.id.split("/").pop() ?? entry.id);
          return (
            <li key={entry.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-mono text-xs">{label}</p>
                {!entry.view && <p className="text-[11px] text-muted-foreground">Not installed in the database now</p>}
              </div>
              <${Button} variant="outline" size="sm" disabled={pending !== null} onClick={() => void run(entry.id, true, label)}>
                {entry.view ? "Restore page" : "Forget"}
              </${Button}>
            </li>
          );
        })}
      </ul>
    </${Card}>
  );
}

/** A local panel's "New view": the SQL manager prepares the change for the CLI; nothing runs here. */
function NewView({ dialect }: { dialect: SchemaMetadata.Dialect }) {
  const [open, setOpen] = ${useState}(false);
  if (open) return <${ViewEditor} change={{ operation: "create" }} dialect={dialect} onClose={() => setOpen(false)} />;
  return (
    <div>
      <${Button} variant="outline" size="sm" onClick={() => setOpen(true)}>
        <${Plus} className="h-3.5 w-3.5" />
        New view
      </${Button}>
    </div>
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
  const problem = data.exposureProblem && (
    <div className="flex items-start gap-3 rounded border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-red-400">
      <${AlertCircle} className="mt-0.5 h-4 w-4 flex-shrink-0" />
      <span>{data.exposureProblem}. Every view's page stays hidden until the file is fixed.</span>
    </div>
  );
  const removed = data.manageable && data.removed.length > 0 && <RemovedPages removed={data.removed} />;
  const create = data.manageable && <NewView dialect={data.dialect} />;
  if (data.views.length === 0) {
    return (
      <div className="space-y-3">
        {problem}
        {create}
        <StateCard title={data.manageable && data.removed.length > 0 ? "Every view's page was removed" : "No view pages"}>
          Create a view in the database, then run <code className="font-mono">npx acaraje update-schema</code> to add its page here. Pages removed
          from the panel are restored from a panel started with <code className="font-mono">next dev</code>.
        </StateCard>
        {removed}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {problem}
      {create}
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
      {removed}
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
