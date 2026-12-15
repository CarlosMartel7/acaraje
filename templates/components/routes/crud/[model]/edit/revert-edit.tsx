import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react");
const useId = imp("useId@react");
const useState = imp("useState@react");
const createPortal = imp("createPortal@react-dom");
const History = imp("History@lucide-react");
const Loader2 = imp("Loader2@lucide-react");
const Button = imp("Button@@/components/ui/button");
const Card = imp("Card@@/components/ui/card");
const Skeleton = imp("Skeleton@@/components/ui/skeleton");
const useRestorePreview = imp("useRestorePreview@@/query/hooks/use-audit");
const useRestoreEdit = imp("useRestoreEdit@@/query/hooks/use-audit");
const RecordHistoryItem = imp("t:RecordHistoryItem@@/lib/audit/queries");
const notify = imp("notify@@/lib/notify");
const humanizeField = imp("humanizeField@@/components/routes/audit/audit-format");
const formatHistoryValue = imp("formatHistoryValue@@/components/routes/audit/audit-format");
const formatOccurredAt = imp("formatOccurredAt@@/components/routes/audit/audit-format");

/**
 * components/routes/crud/[model]/edit/revert-edit.tsx: Record History's Revert. One confirmation
 * shows every field the edit changed, with the record's current value and the value captured
 * before the edit, which the revert restores as a whole. The server rebuilds the plan from the
 * event; if the record changed since this review, the review is read again and has to be
 * confirmed again.
 */
export const writeRevertEdit = () => code`
function Value({ value, type }: { value: unknown; type?: string }) {
  if (value === null || value === undefined) return <span className="font-mono text-xs text-muted-foreground">null</span>;
  return <span className="break-all font-mono text-xs">{${formatHistoryValue}(value, type)}</span>;
}

// A refused revert's reason, from either API layer's hook.
const reasonOf = (err: unknown) => (err as { reason?: unknown } | null)?.reason;

export function RevertEditDialog({
  model,
  id,
  event,
  fieldTypes,
  onClose,
  onReverted,
}: {
  model: string;
  id: string;
  event: ${RecordHistoryItem};
  fieldTypes: Record<string, string>;
  onClose: () => void;
  onReverted?: () => void;
}) {
  const [mounted, setMounted] = ${useState}(false);
  const [stale, setStale] = ${useState}(false);
  const [failure, setFailure] = ${useState}<string | null>(null);
  const titleId = ${useId}();
  const preview = ${useRestorePreview}(model, id, event.id);
  const restore = ${useRestoreEdit}(model, id);
  const busy = restore.isPending || preview.isFetching;
  ${useEffect}(() => setMounted(true), []);

  ${useEffect}(() => {
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape" && !restore.isPending) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [restore.isPending, onClose]);

  const confirm = async () => {
    if (!preview.data) return;
    setFailure(null);
    try {
      const fields = preview.data.fields.length;
      await restore.mutateAsync({ eventId: event.id, version: preview.data.version });
      ${notify}.success({
        title: "Edit reverted",
        description: (fields === 1 ? "1 field" : fields + " fields") + " restored to their values before event #" + event.id + ".",
      });
      onReverted?.();
      onClose();
    } catch (err) {
      if (reasonOf(err) === "changed") {
        // Someone changed the record since this review: show it as it is now, for a fresh confirmation.
        setStale(true);
        await preview.refetch();
        return;
      }
      setFailure(err instanceof Error ? err.message : String(err));
    }
  };

  if (!mounted) return null;
  return ${createPortal}(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <${Card} className="mx-4 flex max-h-[85vh] w-full max-w-2xl flex-col space-y-4 bg-background p-6 shadow-2xl">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/10">
            <${History} className="h-4 w-4 text-primary" />
          </div>
          <div className="space-y-1">
            <p id={titleId} className="text-sm font-semibold">
              Revert this edit?
            </p>
            <p className="text-xs text-muted-foreground">
              Event #{event.id}, {${formatOccurredAt}(event.occurredAt)}. Every field below gets back the value it had before this edit,
              replacing what it holds now. The edit itself stays in the history, and the revert is recorded as a new change.
            </p>
          </div>
        </div>

        {stale && (
          <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs" role="status">
            This record changed since you opened this review, so nothing was reverted. Check its current values below and confirm again.
          </p>
        )}
        {failure && (
          <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive" role="alert">
            {failure}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {preview.isLoading ? (
            <div className="space-y-2" aria-busy="true">
              <${Skeleton} className="h-8 w-full" />
              <${Skeleton} className="h-8 w-full" />
            </div>
          ) : preview.error ? (
            <p className="text-sm text-destructive">This edit can't be reverted: {preview.error.message}</p>
          ) : preview.data ? (
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">Field</th>
                  <th className="py-1.5 pr-3 font-medium">Current value</th>
                  <th className="py-1.5 font-medium">Restored value</th>
                </tr>
              </thead>
              <tbody>
                {preview.data.fields.map((field) => (
                  <tr key={field.field} className="border-t border-border align-top">
                    <td className="py-2 pr-3">
                      {${humanizeField}(field.field)} <span className="font-mono text-[10px] text-muted-foreground">{field.field}</span>
                    </td>
                    <td className="py-2 pr-3">
                      <Value value={field.current} type={fieldTypes[field.field] ?? field.type} />
                    </td>
                    <td className="py-2">
                      <Value value={field.restored} type={fieldTypes[field.field] ?? field.type} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>

        <div className="flex gap-3">
          <${Button} onClick={confirm} disabled={busy || !preview.data} className="flex-1">
            {restore.isPending && <${Loader2} className="h-3.5 w-3.5 animate-spin" />}
            Revert edit
          </${Button}>
          <${Button} variant="ghost" onClick={onClose} disabled={restore.isPending} className="flex-1">
            Cancel
          </${Button}>
        </div>
      </${Card}>
    </div>,
    document.body,
  );
}
`.toString({ prefix: '"use client";' });

export default writeRevertEdit;
