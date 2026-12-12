import { code, imp } from "ts-poet";

const useState = imp("useState@react")
const AlertTriangle = imp("AlertTriangle@lucide-react")
const ExternalLink = imp("ExternalLink@lucide-react")
const Card = imp("Card@@/components/ui/card")
const Button = imp("Button@@/components/ui/button")
const Skeleton = imp("Skeleton@@/components/ui/skeleton")
const Select = imp("Select@@/components/ui/select")
const SelectContent = imp("SelectContent@@/components/ui/select")
const SelectItem = imp("SelectItem@@/components/ui/select")
const SelectTrigger = imp("SelectTrigger@@/components/ui/select")
const SelectValue = imp("SelectValue@@/components/ui/select")
const useAuditCapture = imp("useAuditCapture@@/query/hooks/use-triggers")
const useProposeTrigger = imp("useProposeTrigger@@/query/hooks/use-triggers")
const ProposalReviewPanel = imp("ProposalReviewPanel@./editor")

// The Audit Triggers page's guided capture editor, in a local development panel. For one table it
// chooses the operations, the monitored columns and the capture mode (Detailed, or Summary with or
// without record keys), or disables capture. Like the general editor it changes nothing: "Review"
// shows the effect on capture and the SQL, and "Save for the CLI" writes the reviewed proposal.
// Credentials and binary columns are offered but can't be selected, since events never keep them.
export const writeAuditCaptureEditor = () => code`
const OPERATIONS: Triggers.AuditOperation[] = ["INSERT", "UPDATE", "DELETE"];

const MODES: { mode: Triggers.AuditCaptureSettings["mode"]; label: string; description: string }[] = [
  { mode: "Detailed", label: "Detailed", description: "Keeps each changed record's key and the monitored columns' values." },
  { mode: "Summary", label: "Summary", description: "Keeps which monitored columns changed and how many records, without values." },
];

const EXCLUDED: Record<NonNullable<Triggers.AuditColumnOption["excluded"]>, string> = {
  credential: "credential, never captured",
  binary: "binary, never captured",
};

function describe(capture: Triggers.AuditCaptureSettings): string {
  const mode = capture.mode === "Detailed" ? "Detailed" : capture.summaryKeys ? "Summary with record keys" : "Summary without record keys";
  return capture.operations.join(", ") + " · " + mode + " · " + (capture.fields.length ? capture.fields.join(", ") : "no monitored columns");
}

function SetupNotice({ setup, guide }: { setup: Triggers.AuditSetupState; guide: string }) {
  if (setup.state === "ready") return null;
  const message =
    setup.state === "unconfigured"
      ? "This database has no AuditLogs table, so capture can't be configured yet. Create it from the README's template and apply the migration."
      : setup.state === "incompatible"
        ? "The AuditLogs table is missing " + setup.missing.join(", ") + ". Update it to the README's template before configuring capture."
        : "The AuditLogs table couldn't be checked: " + setup.reason;
  return (
    <div className="flex gap-2.5 rounded-lg border border-border bg-muted/40 p-3 text-xs">
      <${AlertTriangle} className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-destructive" />
      <div className="space-y-1">
        <p>{message}</p>
        <a href={guide} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline">
          How to create the AuditLogs table <${ExternalLink} className="h-3 w-3" />
        </a>
      </div>
    </div>
  );
}

function initialCapture(option: Triggers.AuditTableOption): Triggers.AuditCaptureSettings {
  if (option.installed.status === "configured") return option.installed.capture;
  return {
    operations: [...OPERATIONS],
    fields: option.columns.filter((column) => !column.excluded).map((column) => column.name),
    mode: option.keysAllowed ? "Detailed" : "Summary",
    summaryKeys: false,
  };
}

function CaptureForm({ option, setup, guide }: { option: Triggers.AuditTableOption; setup: Triggers.AuditSetupState; guide: string }) {
  const [capture, setCapture] = ${useState}<Triggers.AuditCaptureSettings>(() => initialCapture(option));
  const [reviewed, setReviewed] = ${useState}<{ input: Triggers.ProposalInput; review: Triggers.ProposalReview } | null>(null);
  const propose = ${useProposeTrigger}();
  const { installed } = option;
  const configurable = option.unavailable === null && installed.status !== "unreadable";

  const update = (change: Partial<Triggers.AuditCaptureSettings>) => {
    setCapture((current) => ({ ...current, ...change }));
    setReviewed(null);
  };
  const toggle = <T,>(list: T[], item: T, on: boolean) => (on ? [...list, item] : list.filter((value) => value !== item));
  const review = (next: Triggers.AuditCaptureSettings | null) => {
    const input: Triggers.ProposalInput = { operation: "audit", table: option.table, capture: next };
    propose.mutate({ input, save: false }, { onSuccess: (result) => setReviewed({ input, review: result }) });
  };
  const save = () => {
    if (!reviewed) return;
    propose.mutate({ input: reviewed.input, save: true }, { onSuccess: (result) => setReviewed({ input: reviewed.input, review: result }) });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1 text-xs">
        {installed.status === "none" && <p className="text-muted-foreground">Not captured: no managed audit trigger is installed on this table.</p>}
        {installed.status === "configured" && (
          <p>
            <span className="text-muted-foreground">Installed:</span> {describe(installed.capture)}
          </p>
        )}
        {installed.status === "configured" && !installed.verified && (
          <p className="text-muted-foreground">
            These settings are read from the triggers but couldn't be checked against their SQL, which records no checksum. Saving a
            change regenerates the triggers from the settings shown here.
          </p>
        )}
        {installed.status === "unreadable" && (
          <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-3">
            <p className="font-medium">The guided editor can't represent the installed audit triggers ({installed.triggers.join(", ")}).</p>
            <p className="text-muted-foreground">{installed.reason}</p>
            <p className="text-muted-foreground">
              Their definitions are kept as they are. Disable capture here, or change them in a migration of your own and run{" "}
              <code>npx acaraje triggers sync</code>.
            </p>
          </div>
        )}
        {option.unavailable && <p className="text-muted-foreground">{option.unavailable}</p>}
      </div>

      {configurable && (
        <>
          <SetupNotice setup={setup} guide={guide} />

          <fieldset className="space-y-1.5 text-xs">
            <legend className="mb-1 font-semibold">Operations</legend>
            <div className="flex flex-wrap gap-4">
              {OPERATIONS.map((operation) => (
                <label key={operation} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={capture.operations.includes(operation)}
                    onChange={(e) => update({ operations: toggle(capture.operations, operation, e.target.checked) })}
                  />
                  {operation}
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-1.5 text-xs">
            <legend className="mb-1 font-semibold">Capture mode</legend>
            {MODES.map(({ mode, label, description }) => (
              <label key={mode} className="flex items-start gap-1.5">
                <input
                  type="radio"
                  name="capture-mode"
                  className="mt-0.5"
                  disabled={mode === "Detailed" && !option.keysAllowed}
                  checked={capture.mode === mode}
                  onChange={() => update({ mode })}
                />
                <span>
                  <span className="font-medium">{label}</span> <span className="text-muted-foreground">{description}</span>
                </span>
              </label>
            ))}
            {capture.mode === "Summary" && (
              <label className="ml-5 flex items-center gap-1.5">
                <input
                  type="checkbox"
                  disabled={!option.keysAllowed}
                  checked={capture.summaryKeys && option.keysAllowed}
                  onChange={(e) => update({ summaryKeys: e.target.checked })}
                />
                Also keep each changed record's key, so a record lookup finds the event
              </label>
            )}
            {!option.keysAllowed && (
              <p className="text-muted-foreground">
                The primary key ({option.primaryKey.join(", ")}) includes a credential or binary column, so record keys can't be kept: only Summary
                without keys is possible.
              </p>
            )}
          </fieldset>

          <fieldset className="space-y-1.5 text-xs">
            <legend className="mb-1 font-semibold">Monitored columns</legend>
            <div className="flex gap-2">
              <${Button}
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => update({ fields: option.columns.filter((column) => !column.excluded).map((column) => column.name) })}
              >
                All
              </${Button}>
              <${Button} type="button" size="sm" variant="ghost" onClick={() => update({ fields: [] })}>
                None
              </${Button}>
            </div>
            <div className="grid max-h-56 grid-cols-2 gap-1 overflow-auto">
              {option.columns.map((column) => (
                <label key={column.name} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    disabled={column.excluded !== null}
                    checked={column.excluded === null && capture.fields.includes(column.name)}
                    onChange={(e) => update({ fields: toggle(capture.fields, column.name, e.target.checked) })}
                  />
                  <span className="font-mono">{column.name}</span>
                  {column.excluded && <span className="text-[10px] text-muted-foreground">({EXCLUDED[column.excluded]})</span>}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}

      {propose.error && <p className="whitespace-pre-wrap text-xs text-destructive">{propose.error.message}</p>}

      <div className="flex flex-wrap gap-2">
        {configurable && (
          <${Button} type="button" size="sm" variant="outline" disabled={propose.isPending} onClick={() => review(capture)}>
            Review
          </${Button}>
        )}
        {installed.status !== "none" && (
          <${Button} type="button" size="sm" variant="outline" disabled={propose.isPending} onClick={() => review(null)}>
            Review disabling capture
          </${Button}>
        )}
        <${Button} type="button" size="sm" disabled={propose.isPending || !reviewed || reviewed.review.saved !== null} onClick={save}>
          Save for the CLI
        </${Button}>
      </div>

      {reviewed && <${ProposalReviewPanel} review={reviewed.review} />}
    </div>
  );
}

export function AuditCaptureEditor({ initialTable, onClose }: { initialTable: string | null; onClose: () => void }) {
  const { data, error, isLoading } = ${useAuditCapture}();
  const [table, setTable] = ${useState}<string | null>(initialTable);
  const option = data?.status === "verified" ? (data.tables.find((candidate) => candidate.table === table) ?? null) : null;

  return (
    <${Card} className="space-y-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Configure audit capture</h2>
        <${Button} type="button" variant="ghost" size="sm" onClick={onClose}>
          Close
        </${Button}>
      </div>

      {isLoading ? (
        <${Skeleton} className="h-32 w-full" />
      ) : error ? (
        <p className="text-xs text-destructive">{error instanceof Error ? error.message : String(error)}</p>
      ) : !data ? null : data.status === "unavailable" ? (
        <p className="text-xs text-destructive">Capture can't be configured until the trigger catalog is read: {data.reason}</p>
      ) : !data.changesAllowed ? (
        <p className="text-xs text-muted-foreground">Audit capture can only be configured in local development (next dev).</p>
      ) : (
        <>
          <${Select} value={table ?? undefined} onValueChange={setTable}>
            <${SelectTrigger} className="h-[38px] text-xs" aria-label="Table to capture">
              <${SelectValue} placeholder="Choose a table…" />
            </${SelectTrigger}>
            <${SelectContent}>
              {data.tables.map((candidate) => (
                <${SelectItem} key={candidate.table} value={candidate.table}>
                  {candidate.table}
                  {candidate.installed.status === "none" ? "" : " · captured"}
                </${SelectItem}>
              ))}
            </${SelectContent}>
          </${Select}>
          {table !== null && !option && <p className="text-xs text-muted-foreground">{table} isn't a table the panel can configure.</p>}
          {option && <CaptureForm key={option.table} option={option} setup={data.setup} guide={data.setupGuide} />}
        </>
      )}
    </${Card}>
  );
}
`.toString({ prefix: '"use client";' });

export default writeAuditCaptureEditor;
