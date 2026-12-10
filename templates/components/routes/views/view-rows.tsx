import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react")
const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const Link = imp("Link=next/link")
const useParams = imp("useParams@next/navigation")
const useRouter = imp("useRouter@next/navigation")
const useSearchParams = imp("useSearchParams@next/navigation")
const AlertCircle = imp("AlertCircle@lucide-react")
const ChevronLeft = imp("ChevronLeft@lucide-react")
const ChevronRight = imp("ChevronRight@lucide-react")
const Info = imp("Info@lucide-react")
const Search = imp("Search@lucide-react")
const cn = imp("cn@@/lib/utils")
const acarajePath = imp("acarajePath@@/lib/acaraje-routes")
const Button = imp("Button@@/components/ui/button")
const Card = imp("Card@@/components/ui/card")
const Input = imp("Input@@/components/ui/input")
const Table = imp("Table@@/components/ui/table")
const TableBody = imp("TableBody@@/components/ui/table")
const TableCell = imp("TableCell@@/components/ui/table")
const TableHead = imp("TableHead@@/components/ui/table")
const TableHeader = imp("TableHeader@@/components/ui/table")
const TableRow = imp("TableRow@@/components/ui/table")
const PageHeader = imp("PageHeader@@/components/routes/skeletons")
const CrudListSkeleton = imp("CrudListSkeleton@@/components/routes/skeletons")
const CrudListBodySkeleton = imp("CrudListBodySkeleton@@/components/routes/skeletons")
const FilterControls = imp("FilterControls@@/components/routes/crud/[model]/filter-bar")
const ReadOnlyBadge = imp("ReadOnlyBadge@@/components/routes/views")
const useViewExposureAction = imp("useViewExposureAction@@/components/routes/views")
const ConfirmDialog = imp("ConfirmDialog@@/components/ui/confirm-dialog")
const EyeOff = imp("EyeOff@lucide-react")
const completeFilters = imp("completeFilters@@/lib/crud/resolve-filters")
const toFilterGroup = imp("toFilterGroup@@/lib/crud/resolve-filters")
const viewFilterSchema = imp("viewFilterSchema@@/lib/views/filters")
const viewOrdering = imp("viewOrdering@@/lib/views/filters")
const viewFromParam = imp("viewFromParam@@/lib/views/paths")
const viewHref = imp("viewHref@@/lib/views/paths")
const viewLabel = imp("viewLabel@@/lib/views/paths")
const useViews = imp("useViews@@/query/hooks/use-views")
const useViewRows = imp("useViewRows@@/query/hooks/use-views")

/**
 * A view's read-only page: its rows with the search, filters and sorting model lists offer, read a
 * page at a time. A view row has no key, so rows don't link anywhere and nothing can be edited,
 * duplicated or deleted; the page says how its rows are ordered and what that means for paging.
 * A local panel can remove the page from the panel (the database view stays) or restore it here.
 */
export const writeViewRowsContent = () => code`
const PAGE_SIZE = 20;

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "object") return JSON.stringify(value);
  const text = String(value);
  return text.length > 60 ? text.slice(0, 60) + "…" : text;
}

function parseFilters(raw: string | null): Crud.FilterGroup {
  if (!raw) return ${toFilterGroup}(undefined);
  try {
    return ${toFilterGroup}(JSON.parse(raw));
  } catch {
    return ${toFilterGroup}(undefined);
  }
}

/** How the rows are ordered, and what a keyless order means for paging. */
function OrderingNote({ ordering }: { ordering: Views.Ordering }) {
  const text =
    ordering.columns.length === 0
      ? "No column of this view can be sorted, so the database picks the row order and pages may overlap."
      : "Views have no key, so rows are ordered by " +
        ordering.columns.join(", ") +
        "." +
        (ordering.complete ? "" : " Rows equal in every sortable column can come in either order.") +
        " Rows that change while you page may repeat or be skipped.";
  return (
    <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
      <${Info} className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
      {text}
    </p>
  );
}

function NotFound({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="space-y-5 p-6">
      <${PageHeader} title={title} actions={action} />
      <${Card} className="px-6 py-12 text-center text-sm text-muted-foreground">
        {children}{" "}
        <${Link} href={${acarajePath}("/views")} className="text-primary hover:underline">
          Back to Database Views
        </${Link}>
      </${Card}>
    </div>
  );
}

export function ViewRowsContent() {
  const params = ${useParams}<{ id: string }>();
  const router = ${useRouter}();
  const searchParams = ${useSearchParams}();
  const list = ${useViews}();
  const views = list.data?.status === "verified" ? list.data.views ?? [] : [];
  const view = ${viewFromParam}(String(params.id ?? ""), views);

  const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);
  const sortField = searchParams.get("sortField") ?? "";
  const sortOrder: Crud.SortOrder = searchParams.get("sortOrder") === "asc" ? "asc" : "desc";
  const filters = ${useMemo}(() => parseFilters(searchParams.get("filters")), [searchParams]);
  const urlSearch = searchParams.get("search") ?? "";
  const [search, setSearch] = ${useState}(urlSearch);

  const push = (overrides: { page?: number; search?: string; filters?: Crud.FilterGroup; sortField?: string; sortOrder?: Crud.SortOrder }) => {
    if (!view) return;
    const next = new URLSearchParams();
    next.set("page", String(overrides.page ?? page));
    const nextSearch = overrides.search ?? urlSearch;
    if (nextSearch) next.set("search", nextSearch);
    const nextFilters = overrides.filters ?? filters;
    if (nextFilters.children.length > 0) next.set("filters", JSON.stringify(nextFilters));
    const nextSortField = overrides.sortField ?? sortField;
    if (nextSortField) {
      next.set("sortField", nextSortField);
      next.set("sortOrder", overrides.sortOrder ?? sortOrder);
    }
    router.push(${viewHref}(view.id) + "?" + next.toString());
  };

  ${useEffect}(() => {
    if (search === urlSearch) return;
    const timer = setTimeout(() => push({ search, page: 1 }), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const rows = ${useViewRows}(view?.id ?? null, {
    page,
    pageSize: PAGE_SIZE,
    search: urlSearch,
    filters: ${completeFilters}(filters),
    sortField,
    sortOrder,
  });

  const exposure = ${useViewExposureAction}();
  const [confirmingRemoval, setConfirmingRemoval] = ${useState}(false);
  const manageable = list.data?.status === "verified" && list.data.manageable;

  if (list.isLoading) return <${CrudListSkeleton} />;
  if (list.error) return <NotFound title="Database Views">{list.error.message}</NotFound>;
  if (!view) {
    const removed = list.data?.status === "verified" ? ${viewFromParam}(String(params.id ?? ""), list.data.removed) : null;
    if (removed?.view) {
      const label = ${viewLabel}(removed.view);
      return (
        <NotFound
          title={label}
          action={
            <${Button} variant="outline" size="sm" disabled={exposure.pending !== null} onClick={() => void exposure.run(removed.id, true, label)}>
              Restore page
            </${Button}>
          }
        >
          This view's page was removed from the panel. The view is still in the database.
        </NotFound>
      );
    }
    return <NotFound title="View not found">The panel shows no page for this view.</NotFound>;
  }

  const rules = ${viewFilterSchema}(view);
  const ordering = rows.data?.ordering ?? ${viewOrdering}(view, sortField ? { field: sortField, order: sortOrder } : null).ordering;
  const searchable = view.columns.some((column) => column.kind === "string");
  const data = rows.data;

  return (
    <div className="space-y-5 p-6">
      <${PageHeader}
        title={<span className="font-mono">{${viewLabel}(view)}</span>}
        description={view.columns.length + " " + (view.columns.length === 1 ? "column" : "columns") + " · Database view"}
        actions={
          <>
            <${ReadOnlyBadge} />
            {manageable && (
              <${Button} variant="outline" size="sm" onClick={() => setConfirmingRemoval(true)}>
                <${EyeOff} className="h-3.5 w-3.5" />
                Remove page
              </${Button}>
            )}
          </>
        }
      />
      <${ConfirmDialog}
        open={confirmingRemoval}
        title={"Remove the page of " + ${viewLabel}(view) + "?"}
        description="The view disappears from the panel, its API and its exports, here and in the next deployment. The view stays in the database, and you can restore the page from Database Views."
        confirmLabel="Remove page"
        busy={exposure.pending !== null}
        onConfirm={async () => {
          const removed = await exposure.run(view.id, false, ${viewLabel}(view));
          setConfirmingRemoval(false);
          if (removed) router.push(${acarajePath}("/views"));
        }}
        onCancel={() => setConfirmingRemoval(false)}
      />
      <OrderingNote ordering={ordering} />

      {searchable && (
        <div className="relative max-w-sm">
          <${Search} className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <${Input} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={"Search " + view.name + "..."} className="pl-9 font-mono" />
        </div>
      )}

      <${FilterControls}
        filterSchema={rules}
        model={view.id}
        filters={filters}
        sortField={sortField}
        sortOrder={sortOrder}
        onFiltersChange={(next) => push({ filters: next, page: 1 })}
        onSortChange={(field, order) => push({ sortField: field, sortOrder: order, page: 1 })}
        defaultSortLabel="Default (column order)"
      />

      {rows.error && (
        <div className="flex items-start gap-3 rounded border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-red-400">
          <${AlertCircle} className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span className="whitespace-pre-wrap">{rows.error.message}</span>
        </div>
      )}

      {rows.isLoading ? (
        <${CrudListBodySkeleton} />
      ) : (
        <${Card} className="overflow-hidden border-border/50">
          <div className="overflow-x-auto">
            <${Table}>
              <${TableHeader}>
                <${TableRow} className="border-b border-border/50 bg-secondary/20 hover:bg-secondary/20">
                  {view.columns.map((column) => (
                    <${TableHead} key={column.name} className="h-auto px-4 py-3 font-mono text-xs font-medium text-muted-foreground">
                      <span className="uppercase tracking-wider">{column.name}</span>
                      {column.type && <span className="ml-1.5 normal-case text-muted-foreground/60">{column.type}</span>}
                    </${TableHead}>
                  ))}
                </${TableRow}>
              </${TableHeader}>
              <${TableBody}>
                {!data || data.records.length === 0 ? (
                  <${TableRow}>
                    <${TableCell} colSpan={Math.max(1, view.columns.length)} className="px-4 py-12 text-center text-sm text-muted-foreground">
                      {data ? "No rows found" : "—"}
                    </${TableCell}>
                  </${TableRow}>
                ) : (
                  data.records.map((record, index) => (
                    <${TableRow} key={(data.page - 1) * data.pageSize + index} className="border-b border-border/20">
                      {view.columns.map((column) => (
                        <${TableCell} key={column.name} className="whitespace-nowrap px-4 py-3 font-mono text-xs" title={String(record[column.name] ?? "")}>
                          {formatCell(record[column.name])}
                        </${TableCell}>
                      ))}
                    </${TableRow}>
                  ))
                )}
              </${TableBody}>
            </${Table}>
          </div>

          {data && (
            <div className="flex items-center justify-between border-t border-border/50 bg-secondary/10 px-4 py-3">
              <span className="font-mono text-xs text-muted-foreground">
                Page {data.page} of {Math.max(1, data.pageCount)} · {data.total} {data.total === 1 ? "row" : "rows"}
              </span>
              <div className="flex items-center gap-1">
                <${Button} variant="outline" size="icon-sm" onClick={() => push({ page: page - 1 })} disabled={page <= 1} className="h-7 w-7" aria-label="Previous page">
                  <${ChevronLeft} className="h-3.5 w-3.5" />
                </${Button}>
                <${Button}
                  variant="outline"
                  size="icon-sm"
                  onClick={() => push({ page: page + 1 })}
                  disabled={page >= data.pageCount}
                  className={${cn}("h-7 w-7")}
                  aria-label="Next page"
                >
                  <${ChevronRight} className="h-3.5 w-3.5" />
                </${Button}>
              </div>
            </div>
          )}
        </${Card}>
      )}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeViewRowsContent;
