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
const auditSummary = imp("auditSummary@@/components/routes/audit/audit-format");
const formatOccurredAt = imp("formatOccurredAt@@/components/routes/audit/audit-format");

/**
 * components/routes/crud/[model]/edit/record-history.tsx: the record page's History tab. It is
 * mounted only while the tab is open, so the history loads on demand and again on every reopen;
 * Refresh picks up changes made elsewhere, and a save in the panel invalidates it.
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

/** One event of the timeline. */
export function HistoryItem({ event }: { event: ${RecordHistoryItem} }) {
  return (
    <li className="rounded-lg border border-border px-4 py-3">
      <p className="text-sm">{${auditSummary}(event)}</p>
      <p className="text-xs text-muted-foreground">{${formatOccurredAt}(event.occurredAt)}</p>
    </li>
  );
}

export function RecordHistory({ model, id }: { model: string; id: string }) {
  const { data, isLoading, error, refetch, isRefetching, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } =
    ${useRecordHistory}(model, id);
  const first = data?.pages[0];
  const events = data?.pages.flatMap((page) => page.events) ?? [];
  const captured = first?.setup.state === "ready" && !!first.identity && first.setup.capturedTables.includes(first.identity.table);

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
          {captured
            ? "No change to this record has been recorded yet, or retention removed the older ones."
            : "This table isn't being captured: it has no Audit Logs capture triggers, so its changes aren't recorded."}
        </Notice>
      ) : (
        <>
          {!captured && (
            <p className="rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
              This table no longer has capture triggers, so newer changes aren't recorded. Events already stored are shown.
            </p>
          )}
          <ol className="space-y-2">
            {events.map((event) => (
              <HistoryItem key={event.id} event={event} />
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
    </section>
  );
}
`.toString({ prefix: '"use client";' });

export default writeRecordHistory;
