import { code, imp } from "ts-poet";

const Card = imp("Card@@/components/ui/card")
const Skeleton = imp("Skeleton@@/components/ui/skeleton")
const useTriggerDetail = imp("useTriggerDetail@@/query/hooks/use-triggers")
const Button = imp("Button@@/components/ui/button")
const TriggerChange = imp("t:TriggerChange@./editor")

// The selected trigger's detail: its metadata, what the catalog didn't provide, how ownership was
// established and its SQL, fetched from the protected detail endpoint.
export const writeTriggerDetail = () => code`
const MISSING_LABELS: Record<Triggers.MissingMetadata, string> = {
  timing: "timing",
  events: "events",
  level: "row or statement level",
  definition: "SQL definition",
  function: "trigger function",
};

const EVIDENCE_LABELS = {
  comment: "the trigger's comment",
  definition: "the trigger's definition",
  function: "the trigger's function",
} as const;

export function NotAvailable() {
  return (
    <span className="text-muted-foreground" title="The database catalog didn't provide this">
      —
    </span>
  );
}

export function OwnershipBadge({ ownership }: { ownership: Triggers.Ownership }) {
  if (!ownership.managed) {
    return <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">Custom</span>;
  }
  return (
    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
      Managed · {ownership.kind} v{ownership.version}
    </span>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1.5 text-xs last:border-b-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-mono">{children}</span>
    </div>
  );
}

function Sql({ label, sql }: { label: string; sql: string | null }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      {sql === null ? (
        <p className="text-xs text-muted-foreground">The database catalog didn't provide it.</p>
      ) : (
        <pre className="max-h-80 overflow-auto rounded-lg bg-muted p-3 font-mono text-[11px] leading-relaxed">{sql}</pre>
      )}
    </div>
  );
}

/**
 * \`onChange\` is given only where general trigger changes may be prepared (local development), and
 * \`onConfigureCapture\` only where a managed audit trigger's table capture may be configured.
 */
export function TriggerDetail({
  id,
  onChange,
  onConfigureCapture,
}: {
  id: string | null;
  onChange?: (change: ${TriggerChange}) => void;
  onConfigureCapture?: (table: string) => void;
}) {
  const { data: trigger, error, isLoading } = ${useTriggerDetail}(id);

  if (!id) {
    return (
      <${Card} className="p-5 text-xs text-muted-foreground">Select a trigger to see its definition.</${Card}>
    );
  }
  if (isLoading) {
    return (
      <${Card} className="space-y-2 p-5">
        <${Skeleton} className="h-5 w-40" />
        <${Skeleton} className="h-32 w-full" />
      </${Card}>
    );
  }
  if (error || !trigger) {
    return (
      <${Card} className="p-5 text-xs text-destructive">
        {error instanceof Error ? error.message : "This trigger is no longer in the last verified catalog."}
      </${Card}>
    );
  }

  return (
    <${Card} className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-mono text-sm font-semibold">{trigger.name}</h2>
        <OwnershipBadge ownership={trigger.ownership} />
      </div>

      {onChange && (
        <div className="flex gap-2">
          <${Button} type="button" size="sm" variant="outline" onClick={() => onChange({ operation: "edit", trigger })}>
            Edit
          </${Button}>
          <${Button} type="button" size="sm" variant="outline" onClick={() => onChange({ operation: "remove", trigger })}>
            Remove
          </${Button}>
        </div>
      )}
      {onConfigureCapture && (
        <${Button} type="button" size="sm" variant="outline" onClick={() => onConfigureCapture(trigger.table)}>
          Configure capture of {trigger.table}
        </${Button}>
      )}

      <div>
        <Field label="Table">{trigger.schema ? trigger.schema + "." + trigger.table : trigger.table}</Field>
        <Field label="Timing">{trigger.timing ?? <NotAvailable />}</Field>
        <Field label="Events">{trigger.events.length ? trigger.events.join(", ") : <NotAvailable />}</Field>
        <Field label="Level">{trigger.level ?? <NotAvailable />}</Field>
        {trigger.enabled !== null && <Field label="State">{trigger.enabled ? "enabled" : "disabled"}</Field>}
      </div>

      <p className="text-xs text-muted-foreground">
        {trigger.ownership.managed
          ? "Managed by Acarajé: its ownership marker was found in " + EVIDENCE_LABELS[trigger.ownership.evidence] + "."
          : "Not managed by Acarajé: no ownership marker was found, whatever its name."}
      </p>

      {trigger.missing.length > 0 && (
        <p className="rounded-lg border border-border bg-muted/40 p-2.5 text-xs text-muted-foreground">
          Partial metadata: the catalog didn't provide the {trigger.missing.map((m) => MISSING_LABELS[m]).join(", ")}.
        </p>
      )}

      <Sql label="Definition" sql={trigger.definition} />
      {trigger.function && (
        <Sql
          label={"Function " + (trigger.function.schema ? trigger.function.schema + "." : "") + trigger.function.name}
          sql={trigger.function.definition}
        />
      )}
    </${Card}>
  );
}
`.toString({ prefix: '"use client";' });

export default writeTriggerDetail;
