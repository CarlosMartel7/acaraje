import { code, imp } from "ts-poet";

const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const Search = imp("Search@lucide-react")
const Info = imp("Info@lucide-react")
const AlertTriangle = imp("AlertTriangle@lucide-react")
const Card = imp("Card@@/components/ui/card")
const Input = imp("Input@@/components/ui/input")
const Select = imp("Select@@/components/ui/select")
const SelectContent = imp("SelectContent@@/components/ui/select")
const SelectItem = imp("SelectItem@@/components/ui/select")
const SelectTrigger = imp("SelectTrigger@@/components/ui/select")
const SelectValue = imp("SelectValue@@/components/ui/select")
const Skeleton = imp("Skeleton@@/components/ui/skeleton")
const PageHeader = imp("PageHeader@@/components/routes/skeletons")
const cn = imp("cn@@/lib/utils")
const useTriggers = imp("useTriggers@@/query/hooks/use-triggers")
const TriggerDetail = imp("TriggerDetail@./detail")
const OwnershipBadge = imp("OwnershipBadge@./detail")
const NotAvailable = imp("NotAvailable@./detail")
const TriggerEditor = imp("TriggerEditor@./editor")
const TriggerChange = imp("t:TriggerChange@./editor")
const AuditCaptureEditor = imp("AuditCaptureEditor@./audit-editor")
const Button = imp("Button@@/components/ui/button")
const Plus = imp("Plus@lucide-react")

// The Triggers and Audit Triggers pages: one component, scoped by the page. Lists what the last
// verified catalog (lib/parsed-triggers.ts) holds, with name search and table and event filters.
// SQL is fetched only for the selected trigger, by the detail view. A server in local development
// also offers creating, editing and removing general triggers (see ./editor) and configuring each
// table's audit capture (see ./audit-editor).
export const writeTriggersContent = () => code`
const ALL = "__all__";
const EVENTS: Triggers.Event[] = ["INSERT", "UPDATE", "DELETE", "TRUNCATE"];

const COPY: Record<Triggers.Scope, { title: string; description: string; empty: string }> = {
  general: {
    title: "Triggers",
    description: "Every installed trigger that isn't a managed audit trigger, including those created outside Acarajé",
    empty: "The database has no triggers outside the managed audit triggers.",
  },
  audit: {
    title: "Audit Triggers",
    description: "Triggers Acarajé manages for audit capture, recognised by their ownership marker",
    empty: "The database has no managed audit triggers.",
  },
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function CatalogNotes({ list }: { list: Extract<Triggers.TriggerList, { status: "verified" }> }) {
  const notes = [...list.capabilities];
  if (list.unidentified > 0) {
    notes.push(list.unidentified + " catalog row" + (list.unidentified === 1 ? " has" : "s have") + " no name or table and can't be shown.");
  }
  return (
    <div className="flex gap-2.5 rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
      <${Info} className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
      <div className="space-y-1">
        <p>
          Read from the {list.dialect} catalog on {formatTime(list.inspectedAt)}. After changing triggers outside the panel, run{" "}
          <code>npx acaraje triggers sync</code> to read them again.
        </p>
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>
    </div>
  );
}

function Unavailable({ reason }: { reason: string }) {
  return (
    <${Card} className="flex gap-3 p-5 text-sm">
      <${AlertTriangle} className="mt-0.5 h-4 w-4 flex-shrink-0 text-destructive" />
      <div className="space-y-1">
        <p className="font-semibold">Installed triggers are unavailable</p>
        <p className="text-xs text-muted-foreground">
          The database's trigger catalog hasn't been read successfully, so the panel can't tell which triggers exist. This
          is not an empty catalog.
        </p>
        <p className="whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">{reason}</p>
        <p className="text-xs text-muted-foreground">
          Once the database is reachable, run <code>npx acaraje triggers sync</code> to read it again.
        </p>
      </div>
    </${Card}>
  );
}

function TriggerRows({
  triggers,
  selectedId,
  onSelect,
}: {
  triggers: Triggers.TriggerSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="text-[11px] uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Name</th>
            <th className="px-3 py-2 font-medium">Table</th>
            <th className="px-3 py-2 font-medium">Timing</th>
            <th className="px-3 py-2 font-medium">Events</th>
            <th className="px-3 py-2 font-medium">Ownership</th>
          </tr>
        </thead>
        <tbody>
          {triggers.map((trigger) => (
            <tr
              key={trigger.id}
              onClick={() => onSelect(trigger.id)}
              aria-selected={trigger.id === selectedId}
              className={${cn}(
                "cursor-pointer border-t border-border transition-colors hover:bg-accent/60",
                trigger.id === selectedId && "bg-accent",
              )}
            >
              <td className="px-3 py-2.5 font-mono font-medium">
                <button type="button" className="text-left" onClick={() => onSelect(trigger.id)}>
                  {trigger.name}
                </button>
                {trigger.missing.length > 0 && (
                  <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground">partial</span>
                )}
              </td>
              <td className="px-3 py-2.5 font-mono">{trigger.schema ? trigger.schema + "." + trigger.table : trigger.table}</td>
              <td className="px-3 py-2.5">{trigger.timing ?? <${NotAvailable} />}</td>
              <td className="px-3 py-2.5">{trigger.events.length ? trigger.events.join(", ") : <${NotAvailable} />}</td>
              <td className="px-3 py-2.5">
                <${OwnershipBadge} ownership={trigger.ownership} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TriggersContent({ scope }: { scope: Triggers.Scope }) {
  const { data, error, isLoading } = ${useTriggers}(scope);
  const [search, setSearch] = ${useState}("");
  const [table, setTable] = ${useState}(ALL);
  const [event, setEvent] = ${useState}(ALL);
  const [selectedId, setSelectedId] = ${useState}<string | null>(null);
  const [change, setChange] = ${useState}<${TriggerChange} | null>(null);
  // The audit capture editor, open on a table (or none chosen yet).
  const [capture, setCapture] = ${useState}<{ table: string | null } | null>(null);
  const copy = COPY[scope];

  const triggers = data?.status === "verified" ? data.triggers : [];
  const tables = ${useMemo}(() => [...new Set(triggers.map((t) => t.table))].sort(), [triggers]);
  const filtered = ${useMemo}(() => {
    const needle = search.trim().toLowerCase();
    return triggers.filter(
      (t) =>
        (!needle || t.name.toLowerCase().includes(needle)) &&
        (table === ALL || t.table === table) &&
        (event === ALL || t.events.includes(event as Triggers.Event)),
    );
  }, [triggers, search, table, event]);

  return (
    <div className="space-y-5 p-6 animate-in">
      <${PageHeader}
        title={copy.title}
        description={copy.description}
        actions={
          data?.status !== "verified" || !data.changesAllowed ? undefined : scope === "general" ? (
            <${Button} type="button" size="sm" onClick={() => setChange({ operation: "create" })}>
              <${Plus} className="h-3.5 w-3.5" />
              New trigger
            </${Button}>
          ) : (
            <${Button} type="button" size="sm" onClick={() => setCapture({ table: null })}>
              <${Plus} className="h-3.5 w-3.5" />
              Configure capture
            </${Button}>
          )
        }
      />

      {isLoading ? (
        <${Card} className="space-y-2 p-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <${Skeleton} key={i} className="h-9 w-full" />
          ))}
        </${Card}>
      ) : error ? (
        <Unavailable reason={error instanceof Error ? error.message : String(error)} />
      ) : !data ? null : data.status === "unavailable" ? (
        <Unavailable reason={data.reason} />
      ) : (
        <>
          <CatalogNotes list={data} />

          <div className="grid items-start gap-4 xl:grid-cols-[1fr_minmax(320px,440px)]">
            <${Card} className="space-y-3.5 p-4">
              <div className="flex flex-wrap gap-2.5">
                <div className="relative min-w-[200px] flex-1">
                  <${Search} className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <${Input}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by name…"
                    aria-label="Search triggers by name"
                    className="h-[38px] pl-9 text-xs"
                  />
                </div>
                <${Select} value={table} onValueChange={setTable}>
                  <${SelectTrigger} className="h-[38px] w-[180px] text-xs" aria-label="Filter by table">
                    <${SelectValue} />
                  </${SelectTrigger}>
                  <${SelectContent}>
                    <${SelectItem} value={ALL}>All tables</${SelectItem}>
                    {tables.map((name) => (
                      <${SelectItem} key={name} value={name}>
                        {name}
                      </${SelectItem}>
                    ))}
                  </${SelectContent}>
                </${Select}>
                <${Select} value={event} onValueChange={setEvent}>
                  <${SelectTrigger} className="h-[38px] w-[150px] text-xs" aria-label="Filter by event">
                    <${SelectValue} />
                  </${SelectTrigger}>
                  <${SelectContent}>
                    <${SelectItem} value={ALL}>All events</${SelectItem}>
                    {EVENTS.map((name) => (
                      <${SelectItem} key={name} value={name}>
                        {name}
                      </${SelectItem}>
                    ))}
                  </${SelectContent}>
                </${Select}>
              </div>

              {triggers.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">{copy.empty}</p>
              ) : filtered.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">No triggers match these filters.</p>
              ) : (
                <TriggerRows triggers={filtered} selectedId={selectedId} onSelect={setSelectedId} />
              )}
            </${Card}>

            {capture ? (
              <${AuditCaptureEditor} key={capture.table ?? ""} initialTable={capture.table} onClose={() => setCapture(null)} />
            ) : change ? (
              <${TriggerEditor} key={change.operation + (change.operation === "create" ? "" : change.trigger.id)} change={change} dialect={data.dialect} onClose={() => setChange(null)} />
            ) : (
              <${TriggerDetail}
                id={selectedId}
                onChange={scope === "general" && data.changesAllowed ? setChange : undefined}
                onConfigureCapture={scope === "audit" && data.changesAllowed ? (table) => setCapture({ table }) : undefined}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeTriggersContent;
