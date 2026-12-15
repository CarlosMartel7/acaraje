import { code, imp } from "ts-poet";

const ScrollText = imp("ScrollText@lucide-react");
const TriangleAlert = imp("TriangleAlert@lucide-react");
const DatabaseZap = imp("DatabaseZap@lucide-react");
const RefreshCw = imp("RefreshCw@lucide-react");
const Button = imp("Button@@/components/ui/button");
const Skeleton = imp("Skeleton@@/components/ui/skeleton");
const useRecordHistory = imp("useRecordHistory@@/query/hooks/use-audit");
const RecordHistoryResult = imp("t:RecordHistoryResult@@/lib/audit/queries");
const RecordHistoryItem = imp("t:RecordHistoryItem@@/lib/audit/queries");
const useState = imp("useState@react");
const Link = imp("Link=next/link");
const ExternalLink = imp("ExternalLink@lucide-react");
const acarajePath = imp("acarajePath@@/lib/acaraje-routes");
const formatOccurredAt = imp("formatOccurredAt@@/components/routes/audit/audit-format");
const historyTitle = imp("historyTitle@@/components/routes/audit/audit-format");
const humanizeField = imp("humanizeField@@/components/routes/audit/audit-format");
const formatHistoryValue = imp("formatHistoryValue@@/components/routes/audit/audit-format");
const auditLogsPath = imp("auditLogsPath@@/components/routes/audit/audit-format");
const joinNames = imp("joinNames@@/components/routes/audit/audit-format");
const actorLabel = imp("actorLabel@@/components/routes/audit/audit-format");
const sourceLabel = imp("sourceLabel@@/components/routes/audit/audit-format");
const LONG_VALUE = imp("LONG_VALUE@@/components/routes/audit/audit-format");
const RotateCcw = imp("RotateCcw@lucide-react");
const RevertEditDialog = imp("RevertEditDialog@./revert-edit");

/**
 * components/routes/crud/[model]/edit/record-history.tsx: the record page's History tab. It is
 * mounted only while the tab is open, so the history loads on demand and again on every reopen;
 * Refresh picks up changes made elsewhere, and a save in the panel invalidates it. Each event is
 * one timeline item, already projected to this record on the server, linking to its full detail
 * in Audit Logs. An edit the server marks revertible offers Revert (./revert-edit.tsx).
 */
export const writeRecordHistory = () => code`
function Notice({ icon: Icon, title, children }: { icon: typeof ${ScrollText}; title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-border px-6 py-12 text-center">
      <Icon className="mb-3 h-8 w-8 text-muted-foreground/40" />
      <p className="text-sm font-medium">{title}</p>
      <div className="mt-1 max-w-md text-xs text-muted-foreground">{children}</div>
    </div>
  );
}

// Why there is no timeline to show, when that comes from the setup rather than the record.
function Unavailable({ result }: { result: ${RecordHistoryResult} }) {
  if (result.unidentifiable) {
    return (
      <Notice icon={${TriangleAlert}} title="History isn't available for this model">
        {result.unidentifiable} Its events, if any, are in Audit Logs.
      </Notice>
    );
  }
  if (result.setup.state === "unconfigured") {
    return (
      <Notice icon={${DatabaseZap}} title="Audit capture isn't set up">
        This database has no AuditLogs table, so no change to this record has been recorded. See the README's Audit Logs
        section to set it up.
      </Notice>
    );
  }
  if (result.setup.state === "incompatible") {
    return (
      <Notice icon={${TriangleAlert}} title="The AuditLogs table isn't compatible">
        It is missing {result.setup.missing.join(", ")}, so its events can't be read. Update it to the README's Audit Logs
        template.
      </Notice>
    );
  }
  return null;
}

// How many field changes an item shows before "Show all".
const FIELDS_SHOWN = 3;

function LongText({ text }: { text: string }) {
  const [open, setOpen] = ${useState}(false);
  if (text.length <= ${LONG_VALUE}) return <span className="break-all font-mono text-xs">{text}</span>;
  return (
    <span className="break-all font-mono text-xs">
      {open ? text : text.slice(0, ${LONG_VALUE}) + "…"}{" "}
      <button type="button" className="font-sans text-primary underline-offset-2 hover:underline" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "Show less" : "Show full value"}
      </button>
    </span>
  );
}

// One side of a change: a value, a captured null, or nothing captured. Told apart in words.
function Side({ values, field, type }: { values: Record<string, unknown> | undefined; field: string; type?: string }) {
  if (!values || !Object.prototype.hasOwnProperty.call(values, field)) return <span className="text-xs italic text-muted-foreground">not captured</span>;
  const value = values[field];
  if (value === null) return <span className="font-mono text-xs">null</span>;
  return <LongText text={${formatHistoryValue}(value, type)} />;
}

type Change = ${RecordHistoryItem}["changes"][number];

// The labels say what each side is, so nothing depends on colour.
function sideLabels(operation: string): { before: string; after: string } {
  if (operation === "INSERT") return { before: "Before", after: "Initial value" };
  if (operation === "DELETE") return { before: "Last value", after: "After" };
  return { before: "Before", after: "After" };
}

function ChangeFields({ change, fields, operation, fieldTypes }: { change: Change; fields: string[]; operation: string; fieldTypes: Record<string, string> }) {
  const [all, setAll] = ${useState}(false);
  const labels = sideLabels(operation);
  const showBefore = change.before !== undefined;
  const showAfter = change.after !== undefined;
  const shown = all ? fields : fields.slice(0, FIELDS_SHOWN);
  if (fields.length === 0 || (!showBefore && !showAfter)) {
    return <p className="text-xs italic text-muted-foreground">No values were captured for this change (only fields that aren't monitored changed).</p>;
  }
  return (
    <div className="space-y-2">
      <dl className="space-y-2">
        {shown.map((field) => (
          <div key={field} className="rounded-md bg-muted/50 px-3 py-2">
            <dt className="text-xs font-medium">
              {${humanizeField}(field)} <span className="font-mono text-[10px] font-normal text-muted-foreground">{field}</span>
            </dt>
            <dd className="mt-1 grid gap-1 text-xs sm:grid-cols-2">
              {showBefore && (
                <div>
                  <span className="mr-1.5 text-muted-foreground">{labels.before}:</span>
                  <Side values={change.before} field={field} type={fieldTypes[field]} />
                </div>
              )}
              {showAfter && (
                <div>
                  <span className="mr-1.5 text-muted-foreground">{labels.after}:</span>
                  <Side values={change.after} field={field} type={fieldTypes[field]} />
                </div>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {fields.length > FIELDS_SHOWN && (
        <button type="button" className="text-xs text-primary underline-offset-2 hover:underline" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "Show fewer fields" : "Show all " + fields.length + " fields"}
        </button>
      )}
    </div>
  );
}

/** One event of the timeline. \`onRevert\` is offered only for an edit the server marked revertible. */
export function HistoryItem({
  event,
  table,
  fieldTypes,
  onRevert,
}: {
  event: ${RecordHistoryItem};
  table: string;
  fieldTypes: Record<string, string>;
  onRevert?: () => void;
}) {
  return (
    <li className="relative pb-6 pl-6 last:pb-0">
      <span className="absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary" aria-hidden="true" />
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-sm font-medium">{${historyTitle}(event)}</h3>
        <div className="flex items-center gap-3">
          {event.revertible && onRevert && (
            <${Button} variant="outline" size="sm" onClick={onRevert} aria-label={"Revert event #" + event.id}>
              <${RotateCcw} className="mr-1.5 h-3.5 w-3.5" />
              Revert
            </${Button}>
          )}
          <${Link} href={${acarajePath}(${auditLogsPath}({ event: event.id }))} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary">
            Event #{event.id} in Audit Logs
            <${ExternalLink} className="h-3 w-3" aria-hidden="true" />
          </${Link}>
        </div>
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">
        <time dateTime={event.occurredAt}>{${formatOccurredAt}(event.occurredAt)}</time>
        {" · by "}
        <span className={event.actor ? "" : "italic"}>{event.actor ? ${actorLabel}(event.actor) : "an unknown actor"}</span>
        {" · source: "}
        <span className={event.source ? "" : "italic"}>{${sourceLabel}(event.source)}</span>
        {event.action ? " · " + event.action : ""}
      </p>

      <div className="mt-2 space-y-2">
        {event.keyChangedFrom !== null && (
          <p className="text-xs text-muted-foreground">
            This change gave the record its current key; it was <span className="font-mono">{event.keyChangedFrom}</span> before. Older
            events are recorded under that key:{" "}
            <${Link} href={${acarajePath}(${auditLogsPath}({ table, record: event.keyChangedFrom }))} className="text-primary underline-offset-2 hover:underline">
              see them in Audit Logs
            </${Link}>
            .
          </p>
        )}
        {event.payloadError ? (
          <p className="text-xs text-muted-foreground">The captured details can't be read ({event.payloadError}).</p>
        ) : event.batchFields !== null ? (
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>
              This record was one of the {event.affectedCount.toLocaleString()} records in a {event.captureMode} event, which keeps
              their keys but not their values.
            </p>
            {event.batchFields.length > 0 && (
              <p>
                Fields changed across the whole batch, not necessarily in this record:{" "}
                <span className="font-mono">{${joinNames}(event.batchFields)}</span>
              </p>
            )}
          </div>
        ) : event.changes.length === 0 ? (
          <p className="text-xs italic text-muted-foreground">No values were captured for this change.</p>
        ) : (
          event.changes.map((change, i) => (
            <div key={i} className="space-y-1">
              {event.changes.length > 1 && (
                <p className="text-[11px] text-muted-foreground">
                  Change {i + 1} of {event.changes.length} in this event
                </p>
              )}
              <ChangeFields change={change} fields={event.fields} operation={event.operation} fieldTypes={fieldTypes} />
            </div>
          ))
        )}
      </div>
    </li>
  );
}

/**
 * \`fieldTypes\` maps the model's field names to their schema types, to format values the way the
 * table does; a recorded field that isn't in the schema any more is shown as recorded.
 */
export function RecordHistory({
  model,
  id,
  fieldTypes,
  onReverted,
}: {
  model: string;
  id: string;
  fieldTypes: Record<string, string>;
  /** Runs after a revert changed the record, so the page can show it as stored. */
  onReverted?: () => void;
}) {
  const { data, isLoading, error, refetch, isRefetching, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } =
    ${useRecordHistory}(model, id);
  const first = data?.pages[0];
  const events = data?.pages.flatMap((page) => page.events) ?? [];
  const capture = first?.setup.state === "ready" ? first.setup.capture : null;
  const captured = capture?.status === "verified" && !!first?.identity && capture.tables.includes(first.identity.table);
  const identity = first?.identity ?? null;
  const previousRecord = first?.previousRecord ?? null;
  const [reverting, setReverting] = ${useState}<${RecordHistoryItem} | null>(null);

  return (
    <section className="space-y-4" aria-label="Record history">
      <div className="flex items-start justify-between gap-4">
        <p className="text-xs text-muted-foreground">
          The changes captured by the database's audit triggers and still kept, newest first. Changes made before capture
          was set up, to fields that aren't monitored, or removed by retention don't appear.
        </p>
        <${Button} variant="outline" size="sm" onClick={() => refetch()} disabled={isLoading || isRefetching}>
          <${RefreshCw} className={"mr-1.5 h-3.5 w-3.5" + (isRefetching ? " animate-spin" : "")} />
          Refresh
        </${Button}>
      </div>

      {isLoading ? (
        <div className="space-y-2" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <${Skeleton} key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : error && !first ? (
        <Notice icon={${TriangleAlert}} title="The history couldn't be loaded">
          {error.message}. The events are still in the database; try again with Refresh.
        </Notice>
      ) : !first ? null : first.unidentifiable || first.setup.state !== "ready" ? (
        <Unavailable result={first} />
      ) : events.length === 0 ? (
        <Notice icon={${ScrollText}} title="No captured changes">
          {capture?.status === "unavailable"
            ? "Capture status is unknown. Run npx acaraje triggers sync to refresh it."
            : captured
            ? "No change to this record has been recorded yet, or retention removed the older ones."
            : "This table isn't being captured: it has no Audit Logs capture triggers, so its changes aren't recorded."}
        </Notice>
      ) : (
        <>
          {capture?.status === "verified" && !captured && (
            <p className="rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
              This table no longer has capture triggers, so newer changes aren't recorded. Events already stored are shown.
            </p>
          )}
          <ol className="ml-1.5 border-l border-border">
            {events.map((event) => (
              <HistoryItem key={event.id} event={event} table={identity?.table ?? ""} fieldTypes={fieldTypes} onRevert={() => setReverting(event)} />
            ))}
          </ol>
          {isFetchNextPageError && <p className="text-xs text-destructive">Couldn't load earlier events: {error?.message}</p>}
          {hasNextPage && (
            <div className="flex justify-center">
              <${Button} variant="outline" size="sm" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
                {isFetchingNextPage ? "Loading…" : "Load more"}
              </${Button}>
            </div>
          )}
        </>
      )}

      {first && !hasNextPage && previousRecord && identity && (
        // Older events with this key belong to an earlier record that had it; they stay in Audit Logs.
        <p className="rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
          {previousRecord.boundary === "deletion" ? (
            <>
              This key was deleted on {${formatOccurredAt}(previousRecord.occurredAt)} and used again, so older events with it belong to an
              earlier record and aren't shown here.{" "}
              <${Link} href={${acarajePath}(${auditLogsPath}({ event: previousRecord.eventId }))} className="text-primary underline-offset-2 hover:underline">
                Open that deletion in Audit Logs
              </${Link}>
              .
            </>
          ) : (
            <>
              This record {previousRecord.boundary === "creation" ? "was created" : "took this key"} on{" "}
              {${formatOccurredAt}(previousRecord.occurredAt)}. Older events with the same key belong to an earlier record that had it, and
              aren't shown here.{" "}
              <${Link}
                href={${acarajePath}(${auditLogsPath}({ table: identity.table, record: Object.values(identity.key)[0] }))}
                className="text-primary underline-offset-2 hover:underline"
              >
                See them in Audit Logs
              </${Link}>
              .
            </>
          )}
        </p>
      )}
      {identity && (
        <p className="text-xs text-muted-foreground">
          To filter this record's events by period, actor or operation, or to find events of a deleted record,{" "}
          <${Link}
            href={${acarajePath}(${auditLogsPath}({ table: identity.table, record: Object.values(identity.key)[0] }))}
            className="text-primary underline-offset-2 hover:underline"
          >
            open them in Audit Logs
          </${Link}>
          .
        </p>
      )}
      {reverting && (
        <${RevertEditDialog} model={model} id={id} event={reverting} fieldTypes={fieldTypes} onClose={() => setReverting(null)} onReverted={onReverted} />
      )}
    </section>
  );
}
`.toString({ prefix: '"use client";' });

export default writeRecordHistory;
