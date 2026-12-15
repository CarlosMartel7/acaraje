import { code, imp } from "ts-poet";

const useState = imp("useState@react");
const ScrollText = imp("ScrollText@lucide-react");
const SearchX = imp("SearchX@lucide-react");
const TriangleAlert = imp("TriangleAlert@lucide-react");
const DatabaseZap = imp("DatabaseZap@lucide-react");
const Button = imp("Button@@/components/ui/button");
const Input = imp("Input@@/components/ui/input");
const Skeleton = imp("Skeleton@@/components/ui/skeleton");
const Select = imp("Select@@/components/ui/select");
const SelectContent = imp("SelectContent@@/components/ui/select");
const SelectItem = imp("SelectItem@@/components/ui/select");
const SelectTrigger = imp("SelectTrigger@@/components/ui/select");
const SelectValue = imp("SelectValue@@/components/ui/select");
const Table = imp("Table@@/components/ui/table");
const TableBody = imp("TableBody@@/components/ui/table");
const TableCell = imp("TableCell@@/components/ui/table");
const TableHead = imp("TableHead@@/components/ui/table");
const TableHeader = imp("TableHeader@@/components/ui/table");
const TableRow = imp("TableRow@@/components/ui/table");
const AuditFilters = imp("t:AuditFilters@@/lib/audit/queries");
const AuditSetup = imp("t:AuditSetup@@/lib/audit/queries");
const AuditCaptureStatus = imp("t:AuditCaptureStatus@@/lib/audit/queries");
const AUDIT_OPERATIONS = imp("AUDIT_OPERATIONS@@/lib/audit/contract");
const AUDIT_ACTIONS = imp("AUDIT_ACTIONS@@/lib/audit/contract");
const useAuditEvents = imp("useAuditEvents@@/query/hooks/use-audit");
const AuditEventDetail = imp("AuditEventDetail@./event-detail");
const auditSummary = imp("auditSummary@./audit-format");
const actorLabel = imp("actorLabel@./audit-format");
const sourceLabel = imp("sourceLabel@./audit-format");
const localInputToIso = imp("localInputToIso@./audit-format");
const formatOccurredAt = imp("formatOccurredAt@./audit-format");
const joinNames = imp("joinNames@./audit-format");

/**
 * components/routes/audit/index.tsx: the global Audit Logs viewer. Newest events first, filtered
 * and paged on the server; an event opens beside the list. It only reads: cleanup and retention
 * stay with the project.
 */
export const writeAuditLogsContent = () => code`
const ALL = "all";

interface FilterForm {
  table: string;
  operation: string;
  action: string;
  actor: string;
  record: string;
  from: string;
  to: string;
}

const EMPTY_FORM: FilterForm = { table: "", operation: ALL, action: ALL, actor: "", record: "", from: "", to: "" };

function toFilters(form: FilterForm): ${AuditFilters} {
  return {
    table: form.table.trim() || undefined,
    operation: form.operation === ALL ? undefined : (form.operation as ${AuditFilters}["operation"]),
    action: form.action === ALL ? undefined : (form.action as ${AuditFilters}["action"]),
    actor: form.actor.trim() || undefined,
    record: form.record.trim() || undefined,
    from: ${localInputToIso}(form.from),
    to: ${localInputToIso}(form.to),
  };
}

function Notice({ icon: Icon, title, children }: { icon: typeof ${ScrollText}; title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-border py-16 text-center">
      <Icon className="mb-4 h-10 w-10 text-muted-foreground/40" />
      <p className="text-sm font-medium">{title}</p>
      <div className="mt-1 max-w-md text-xs text-muted-foreground">{children}</div>
    </div>
  );
}

function SetupNotice({ setup }: { setup: Exclude<${AuditSetup}, { state: "ready" }> }) {
  if (setup.state === "unconfigured") {
    return (
      <Notice icon={${DatabaseZap}} title="Audit capture isn't set up">
        This database has no AuditLogs table. Add it from the README's Audit Logs templates and apply the migration, then
        configure the audit triggers for the tables to capture.
      </Notice>
    );
  }
  return (
    <Notice icon={${TriangleAlert}} title="The AuditLogs table isn't compatible">
      It is missing {setup.missing.join(", ")}. Update it to the README's Audit Logs template; until then it stays an
      ordinary table and no events are shown.
    </Notice>
  );
}

// A compatible AuditLogs table only stores events: changes are recorded once a table has capture
// triggers, which the setup reads from the database's catalog.
// Which tables are captured comes from the trigger catalog as last read, so it says when that was.
function CaptureStatus({ capture }: { capture: ${AuditCaptureStatus} }) {
  if (capture.status === "unavailable") {
    return (
      <div className="flex gap-3 rounded-xl border border-border p-4">
        <${TriangleAlert} className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div>
          <p className="text-sm font-medium">Which tables are captured is unknown</p>
          <p className="mt-1 text-xs text-muted-foreground">
            The trigger catalog hasn't been read ({capture.reason}). Run <code>npx acaraje triggers sync</code> once the database is
            reachable. Events already stored are still shown.
          </p>
        </div>
      </div>
    );
  }
  const readAt = "As of the trigger catalog read on " + ${formatOccurredAt}(capture.inspectedAt) + ".";
  if (capture.tables.length === 0) {
    return (
      <div className="flex gap-3 rounded-xl border border-border p-4">
        <${TriangleAlert} className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div>
          <p className="text-sm font-medium">No table is being captured</p>
          <p className="mt-1 text-xs text-muted-foreground">
            The AuditLogs table is ready, but no table has Audit Logs capture triggers, so no change is being recorded.
            Events already stored are still shown. {readAt}
          </p>
        </div>
      </div>
    );
  }
  return (
    <p className="text-xs text-muted-foreground">
      Capturing changes to {${joinNames}(capture.tables)}. {readAt}
    </p>
  );
}

/** Where a link into the log starts: the filters to apply and the event to open. */
export interface AuditLogsStart {
  initialTable?: string;
  initialRecord?: string;
  initialEvent?: number | null;
}

export function AuditLogsContent({ initialTable = "", initialRecord = "", initialEvent = null }: AuditLogsStart = {}) {
  const initialForm: FilterForm = { ...EMPTY_FORM, table: initialTable, record: initialRecord };
  const [form, setForm] = ${useState}<FilterForm>(initialForm);
  const [filters, setFilters] = ${useState}<${AuditFilters}>(() => toFilters(initialForm));
  // The cursors of the pages before the current one; the last entry is the current page's.
  const [cursors, setCursors] = ${useState}<(number | null)[]>([null]);
  const [openId, setOpenId] = ${useState}<number | null>(initialEvent);
  const cursor = cursors[cursors.length - 1];
  const { data, isLoading, isFetching, error } = ${useAuditEvents}(filters, cursor);
  const filtered = Object.values(filters).some(Boolean);

  const set = (name: keyof FilterForm) => (value: string) => setForm((current) => ({ ...current, [name]: value }));
  const apply = (next: FilterForm) => {
    setFilters(toFilters(next));
    setCursors([null]);
  };

  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1 space-y-5 overflow-y-auto p-6 animate-in">
        <div>
          <h1 className="text-xl font-semibold">Audit Logs</h1>
          <p className="text-sm text-muted-foreground">
            Changes captured by the database's audit triggers, newest first. Only events still kept by the project's
            retention are shown.
          </p>
        </div>

        {data?.setup.state === "ready" && <CaptureStatus capture={data.setup.capture} />}

        <form
          className="grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(170px,1fr))]"
          onSubmit={(e) => {
            e.preventDefault();
            apply(form);
          }}
        >
          <${Input} value={form.table} onChange={(e) => set("table")(e.target.value)} placeholder="Table" aria-label="Table" className="h-[38px] text-xs" />
          <${Select} value={form.operation} onValueChange={set("operation")}>
            <${SelectTrigger} aria-label="Operation" className="h-[38px] text-xs">
              <${SelectValue} />
            </${SelectTrigger}>
            <${SelectContent}>
              <${SelectItem} value={ALL}>Any operation</${SelectItem}>
              {${AUDIT_OPERATIONS}.map((operation) => (
                <${SelectItem} key={operation} value={operation}>{operation}</${SelectItem}>
              ))}
            </${SelectContent}>
          </${Select}>
          <${Select} value={form.action} onValueChange={set("action")}>
            <${SelectTrigger} aria-label="Action" className="h-[38px] text-xs">
              <${SelectValue} />
            </${SelectTrigger}>
            <${SelectContent}>
              <${SelectItem} value={ALL}>Any action</${SelectItem}>
              {${AUDIT_ACTIONS}.map((action) => (
                <${SelectItem} key={action} value={action}>{action}</${SelectItem}>
              ))}
            </${SelectContent}>
          </${Select}>
          <${Input} value={form.actor} onChange={(e) => set("actor")(e.target.value)} placeholder="Actor" aria-label="Actor" className="h-[38px] text-xs" />
          <${Input} value={form.record} onChange={(e) => set("record")(e.target.value)} placeholder="Record key" aria-label="Record key" className="h-[38px] text-xs" />
          <${Input} type="datetime-local" value={form.from} onChange={(e) => set("from")(e.target.value)} aria-label="From" className="h-[38px] text-xs" />
          <${Input} type="datetime-local" value={form.to} onChange={(e) => set("to")(e.target.value)} aria-label="To" className="h-[38px] text-xs" />
          <div className="flex gap-2">
            <${Button} type="submit" size="sm" className="h-[38px] flex-1">Filter</${Button}>
            <${Button}
              type="button"
              variant="ghost"
              size="sm"
              className="h-[38px]"
              onClick={() => {
                setForm(EMPTY_FORM);
                apply(EMPTY_FORM);
              }}
            >
              Clear
            </${Button}>
          </div>
        </form>

        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }, (_, i) => (
              <${Skeleton} key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : error ? (
          <Notice icon={${TriangleAlert}} title="The audit log couldn't be read">
            {error.message}. The events are still in the database; try again later.
          </Notice>
        ) : !data ? null : data.setup.state !== "ready" ? (
          <SetupNotice setup={data.setup} />
        ) : data.events.length === 0 ? (
          <Notice icon={filtered ? ${SearchX} : ${ScrollText}} title={filtered ? "No events match these filters" : "No events yet"}>
            {filtered
              ? "Change or clear the filters to see other events."
              : data.setup.capture.status === "verified" && data.setup.capture.tables.length === 0
                ? "Nothing is recorded until a table has capture triggers."
                : "No captured change has been recorded yet, or retention removed the older ones."}
          </Notice>
        ) : (
          <>
            <div className={isFetching ? "opacity-60 transition-opacity" : "transition-opacity"}>
              <${Table}>
                <${TableHeader}>
                  <${TableRow}>
                    <${TableHead}>When</${TableHead}>
                    <${TableHead}>Table</${TableHead}>
                    <${TableHead}>Change</${TableHead}>
                    <${TableHead}>Action</${TableHead}>
                    <${TableHead}>Actor</${TableHead}>
                    <${TableHead}>Source</${TableHead}>
                  </${TableRow}>
                </${TableHeader}>
                <${TableBody}>
                  {data.events.map((event) => (
                    <${TableRow}
                      key={event.id}
                      onClick={() => setOpenId(event.id)}
                      className={"cursor-pointer" + (openId === event.id ? " bg-accent" : "")}
                      aria-selected={openId === event.id}
                    >
                      <${TableCell} className="whitespace-nowrap text-xs">{${formatOccurredAt}(event.occurredAt)}</${TableCell}>
                      <${TableCell} className="font-mono text-xs">{event.tableName}</${TableCell}>
                      <${TableCell} className="text-xs">
                        <span className="mr-2 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">{event.operation}</span>
                        {${auditSummary}(event)}
                        <span className="ml-2 text-[10px] text-muted-foreground">{event.captureMode}</span>
                      </${TableCell}>
                      <${TableCell} className={event.action ? "text-xs" : "text-xs italic text-muted-foreground"}>{event.action ?? "None"}</${TableCell}>
                      <${TableCell} className={event.actor ? "text-xs" : "text-xs italic text-muted-foreground"}>{${actorLabel}(event.actor)}</${TableCell}>
                      <${TableCell} className={event.source ? "text-xs" : "text-xs italic text-muted-foreground"}>{${sourceLabel}(event.source)}</${TableCell}>
                    </${TableRow}>
                  ))}
                </${TableBody}>
              </${Table}>
            </div>
            <div className="flex items-center justify-end gap-2">
              <${Button} variant="outline" size="sm" disabled={cursors.length === 1} onClick={() => setCursors(cursors.slice(0, -1))}>
                Newer
              </${Button}>
              <${Button} variant="outline" size="sm" disabled={data.nextCursor === null} onClick={() => setCursors([...cursors, data.nextCursor])}>
                Older
              </${Button}>
            </div>
          </>
        )}
      </div>

      {openId !== null && <${AuditEventDetail} key={openId} id={openId} onClose={() => setOpenId(null)} onOpenEvent={setOpenId} />}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeAuditLogsContent;
