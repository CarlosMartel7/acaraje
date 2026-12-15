import { code, imp } from "ts-poet";

const useState = imp("useState@react");
const X = imp("X@lucide-react");
const Button = imp("Button@@/components/ui/button");
const Skeleton = imp("Skeleton@@/components/ui/skeleton");
const useAuditEvent = imp("useAuditEvent@@/query/hooks/use-audit");
const AUDIT_RECORDS_PAGE = imp("AUDIT_RECORDS_PAGE@@/lib/audit/queries");
const auditSummary = imp("auditSummary@./audit-format");
const capturedCell = imp("capturedCell@./audit-format");
const CapturedCell = imp("t:CapturedCell@./audit-format");
const recordFields = imp("recordFields@./audit-format");
const recordKeyLabel = imp("recordKeyLabel@./audit-format");
const actorLabel = imp("actorLabel@./audit-format");
const sourceLabel = imp("sourceLabel@./audit-format");
const formatOccurredAt = imp("formatOccurredAt@./audit-format");

/**
 * components/routes/audit/event-detail.tsx: one event, opened from the list. Its records are
 * fetched a page at a time; the browser never receives the whole payload.
 */
export const writeAuditEventDetail = () => code`
function Cell({ cell }: { cell: ${CapturedCell} }) {
  if (cell.kind === "uncaptured") return <span className="italic text-muted-foreground/70">not captured</span>;
  if (cell.kind === "null") return <span className="font-mono text-xs text-warning">null</span>;
  return <span className="break-all font-mono text-xs">{cell.text}</span>;
}

function Meta({ label, value, unknown }: { label: string; value: string; unknown?: boolean }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={unknown ? "text-sm italic text-muted-foreground" : "text-sm"}>{value}</dd>
    </div>
  );
}

/** \`onOpenEvent\` opens another event in its place: the one a reversal reverses. */
export function AuditEventDetail({ id, onClose, onOpenEvent }: { id: number; onClose: () => void; onOpenEvent: (id: number) => void }) {
  const [offset, setOffset] = ${useState}(0);
  const { data, isLoading, error } = ${useAuditEvent}(id, offset);
  const event = data?.event ?? null;
  const records = event?.records ?? null;

  return (
    <aside className="flex h-full w-full flex-col border-l border-border bg-card lg:w-[460px]" aria-label="Audit event">
      <div className="flex items-center justify-between border-b border-border px-5 py-4">
        <h2 className="text-sm font-semibold">Event #{id}</h2>
        <${Button} variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close event">
          <${X} className="h-4 w-4" />
        </${Button}>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {isLoading ? (
          <div className="space-y-3">
            <${Skeleton} className="h-5 w-2/3" />
            <${Skeleton} className="h-24 w-full" />
          </div>
        ) : error ? (
          <p className="text-sm text-destructive">Couldn't load this event: {error.message}</p>
        ) : !event ? (
          <p className="text-sm text-muted-foreground">This event is no longer available.</p>
        ) : (
          <>
            <p className="text-sm font-medium">
              {event.tableName}: {${auditSummary}(event)}
            </p>
            <dl className="grid grid-cols-2 gap-3">
              <Meta label="When" value={${formatOccurredAt}(event.occurredAt)} />
              <Meta label="Operation" value={event.operation} />
              <Meta label="Action" value={event.action ?? "None (outside the panel)"} unknown={!event.action} />
              <Meta label="Actor" value={${actorLabel}(event.actor)} unknown={!event.actor} />
              <Meta label="Source" value={${sourceLabel}(event.source)} unknown={!event.source} />
              <Meta label="Capture mode" value={event.captureMode} />
              {event.originalEventId !== null && (
                <div>
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Reverses</dt>
                  <dd className="text-sm">
                    <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => onOpenEvent(event.originalEventId!)}>
                      Event #{event.originalEventId}
                    </button>
                  </dd>
                </div>
              )}
            </dl>

            {event.payloadError ? (
              <p className="rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
                The captured details can't be read ({event.payloadError}).
              </p>
            ) : !records ? (
              <p className="rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
                This {event.captureMode} event stores the count and changed fields only, without record keys.
              </p>
            ) : (
              <section className="space-y-3" aria-label="Affected records">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    Records {records.total === 0 ? 0 : records.offset + 1}–{Math.min(records.offset + records.items.length, records.total)} of {records.total}
                  </span>
                  <div className="flex gap-2">
                    <${Button} variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - ${AUDIT_RECORDS_PAGE}))}>
                      Previous
                    </${Button}>
                    <${Button}
                      variant="outline"
                      size="sm"
                      disabled={offset + ${AUDIT_RECORDS_PAGE} >= records.total}
                      onClick={() => setOffset(offset + ${AUDIT_RECORDS_PAGE})}
                    >
                      Next
                    </${Button}>
                  </div>
                </div>
                {records.items.map((record) => {
                  const fields = ${recordFields}(event.fields ?? [], record);
                  const showBefore = record.before !== undefined;
                  const showAfter = record.after !== undefined;
                  return (
                    <div key={${recordKeyLabel}(record.key)} className="rounded-lg border border-border">
                      <div className="border-b border-border px-3 py-2 font-mono text-xs">{${recordKeyLabel}(record.key)}</div>
                      {fields.length === 0 || (!showBefore && !showAfter) ? (
                        <p className="px-3 py-2 text-xs italic text-muted-foreground">No values captured</p>
                      ) : (
                        <table className="w-full text-left">
                          <thead>
                            <tr className="text-[11px] text-muted-foreground">
                              <th className="px-3 py-1.5 font-normal">Field</th>
                              {showBefore && <th className="px-3 py-1.5 font-normal">Before</th>}
                              {showAfter && <th className="px-3 py-1.5 font-normal">After</th>}
                            </tr>
                          </thead>
                          <tbody>
                            {fields.map((field) => (
                              <tr key={field} className="border-t border-border/60 align-top">
                                <td className="px-3 py-1.5 font-mono text-xs">{field}</td>
                                {showBefore && (
                                  <td className="px-3 py-1.5">
                                    <Cell cell={${capturedCell}(record.before, field)} />
                                  </td>
                                )}
                                {showAfter && (
                                  <td className="px-3 py-1.5">
                                    <Cell cell={${capturedCell}(record.after, field)} />
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  );
                })}
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
`.toString({ prefix: '"use client";' });

export default writeAuditEventDetail;
