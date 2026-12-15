import { code, imp } from "ts-poet";

const useState = imp("useState@react")
const useRouter = imp("useRouter@next/navigation")
const useSearchParams = imp("useSearchParams@next/navigation")
const Braces = imp("Braces@lucide-react")
const Search = imp("Search@lucide-react")
const cn = imp("cn@@/lib/utils")
const Card = imp("Card@@/components/ui/card")
const Input = imp("Input@@/components/ui/input")
const Select = imp("Select@@/components/ui/select")
const SelectContent = imp("SelectContent@@/components/ui/select")
const SelectItem = imp("SelectItem@@/components/ui/select")
const SelectTrigger = imp("SelectTrigger@@/components/ui/select")
const SelectValue = imp("SelectValue@@/components/ui/select")
const RoutinesHeader = imp("RoutinesHeader@@/components/routes/skeletons")
const RoutinesSkeleton = imp("RoutinesSkeleton@@/components/routes/skeletons")
const RoutineDetail = imp("RoutineDetail@./detail")
const AcarajeCalls_routines = imp("AcarajeCalls_routines=./[[api-calls]]")

export const writeRoutinesContent = () => code`
type KindFilter = "all" | SchemaMetadata.Routine["kind"];

const KIND_LABELS: Record<SchemaMetadata.Routine["kind"], string> = {
  function: "Functions",
  procedure: "Procedures",
  aggregate: "Aggregates",
  window: "Window functions",
};

/** A page-wide state in place of the list: nothing published yet, or a database without routines. */
function StateCard({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <${Card} className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <span className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
        <${Braces} className="h-5 w-5" />
      </span>
      <p className="text-sm font-semibold">{title}</p>
      {children && <p className="mt-1 max-w-md text-xs text-muted-foreground">{children}</p>}
    </${Card}>
  );
}

export function RoutinesContent() {
  const router = ${useRouter}();
  const searchParams = ${useSearchParams}();
  const [search, setSearch] = ${useState}("");
  const [schema, setSchema] = ${useState}("all");
  const [kind, setKind] = ${useState}<KindFilter>("all");

  const { data, isLoading, error, filtered, schemas, kinds, selected, detail, handleSelect } = ${AcarajeCalls_routines}({
    search,
    schema,
    kind,
    selectedId: searchParams.get("routine"),
    router,
  });

  if (isLoading) return <${RoutinesSkeleton} />;

  let body: React.ReactNode;
  if (error || !data) {
    body = <StateCard title="The routines couldn't be loaded">{error ? String(error.message ?? error) : null}</StateCard>;
  } else if (data.status === "unavailable") {
    body = (
      <StateCard title="Routines aren't available yet">
        {data.reason} Run npx acaraje update-schema once the database is reachable to read its catalog.
      </StateCard>
    );
  } else if (data.routines === null) {
    const reason = data.unavailable.find((entry) => entry.section === "routines");
    body = <StateCard title="This database has no routines Acaraje can list">{reason?.reason}</StateCard>;
  } else {
    const unreadable = data.unavailable.find((entry) => entry.section === "routines");
    const unreadableDefinitions = data.unavailable.find((entry) => entry.section === "routine-definitions");
    body = (
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(260px,340px)_1fr]">
        <${Card} className="space-y-3 p-4">
          <div className="relative">
            <${Search} className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <${Input}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search names and signatures…"
              aria-label="Search routines"
              className="h-[38px] pl-9 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <${Select} value={schema} onValueChange={setSchema}>
              <${SelectTrigger} className="h-[34px] text-xs" aria-label="Schema">
                <${SelectValue} />
              </${SelectTrigger}>
              <${SelectContent}>
                <${SelectItem} value="all">All schemas</${SelectItem}>
                {schemas.map((name) => (
                  <${SelectItem} key={name} value={name}>
                    {name || "(default)"}
                  </${SelectItem}>
                ))}
              </${SelectContent}>
            </${Select}>
            <${Select} value={kind} onValueChange={(v) => setKind(v as KindFilter)}>
              <${SelectTrigger} className="h-[34px] text-xs" aria-label="Kind">
                <${SelectValue} />
              </${SelectTrigger}>
              <${SelectContent}>
                <${SelectItem} value="all">All kinds</${SelectItem}>
                {kinds.map((k) => (
                  <${SelectItem} key={k} value={k}>
                    {KIND_LABELS[k]}
                  </${SelectItem}>
                ))}
              </${SelectContent}>
            </${Select}>
          </div>
          {unreadable && <p className="rounded-md bg-secondary px-3 py-2 text-[11px] text-muted-foreground">Routines couldn't be read: {unreadable.reason}</p>}
          {unreadableDefinitions && (
            <p className="rounded-md bg-secondary px-3 py-2 text-[11px] text-muted-foreground">Some definitions couldn't be read: {unreadableDefinitions.reason}</p>
          )}
          {filtered.length === 0 ? (
            <p className="px-3.5 py-6 text-center text-xs text-muted-foreground">
              {data.routines.length === 0 ? (unreadable ? "No routines could be listed." : "The database has no routines.") : "No routines match your filters"}
            </p>
          ) : (
            <ul className="flex max-h-[calc(100vh-20rem)] flex-col gap-1 overflow-y-auto">
              {filtered.map((routine) => {
                const isSelected = routine.id === selected;
                return (
                  <li key={routine.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(routine.id)}
                      aria-current={isSelected ? "true" : undefined}
                      className={${cn}(
                        "w-full rounded-lg px-3.5 py-2.5 text-left transition-colors",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                        isSelected ? "bg-accent shadow-[inset_3px_0_0_hsl(var(--primary))]" : "hover:bg-accent/60",
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 truncate font-mono text-[13px]">{routine.name}</span>
                        <span className="ml-auto flex-shrink-0 text-[10px] text-muted-foreground">{routine.kind}</span>
                      </span>
                      <span className="block truncate font-mono text-[10px] text-muted-foreground">
                        {(routine.schema ? routine.schema + "." : "") + routine.signature}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </${Card}>

        <${RoutineDetail}
          detail={detail.data}
          loading={selected !== null && detail.isLoading}
          notFound={selected !== null && !detail.isLoading && !detail.data}
        />
      </div>
    );
  }

  const summary =
    data?.status === "verified" && data.routines
      ? data.routines.length + " routine" + (data.routines.length === 1 ? "" : "s") + ", read on " + new Date(data.verifiedAt).toLocaleString()
      : undefined;

  return (
    <div className="space-y-5 p-6 animate-in">
      <${RoutinesHeader} />
      {summary && <p className="-mt-3 text-[11px] text-muted-foreground">{summary}</p>}
      {body}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeRoutinesContent;
