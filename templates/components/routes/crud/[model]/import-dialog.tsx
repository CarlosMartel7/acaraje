import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react");
const useRef = imp("useRef@react");
const useState = imp("useState@react");
const createPortal = imp("createPortal@react-dom");
const AlertCircle = imp("AlertCircle@lucide-react");
const CheckCircle2 = imp("CheckCircle2@lucide-react");
const Copy = imp("Copy@lucide-react");
const FileUp = imp("FileUp@lucide-react");
const Loader2 = imp("Loader2@lucide-react");
const X = imp("X@lucide-react");
const toast = imp("toast@sonner");
const Button = imp("Button@@/components/ui/button");
const Card = imp("Card@@/components/ui/card");
const Select = imp("Select@@/components/ui/select");
const SelectContent = imp("SelectContent@@/components/ui/select");
const SelectItem = imp("SelectItem@@/components/ui/select");
const SelectTrigger = imp("SelectTrigger@@/components/ui/select");
const SelectValue = imp("SelectValue@@/components/ui/select");
const ImportInfo = imp("t:ImportInfo@@/lib/import/client");
const ImportPreview = imp("t:ImportPreview@@/lib/import/client");
const CommitFailureView = imp("t:CommitFailureView@@/lib/import/client");
const ImportOutcome = imp("t:ImportOutcome@@/lib/import/commit");
const ImportMapping = imp("t:ImportMapping@@/lib/import/mapping");
const requestImportPreview = imp("requestImportPreview@@/lib/import/client");
const requestImportCommit = imp("requestImportCommit@@/lib/import/client");
const newImportRequestId = imp("newImportRequestId@@/lib/import/client");
const latestRequest = imp("latestRequest@@/lib/import/client");
const describeLimits = imp("describeLimits@@/lib/import/client");
const targetKey = imp("targetKey@@/lib/import/client");
const targetFromKey = imp("targetFromKey@@/lib/import/client");
const targetOptions = imp("targetOptions@@/lib/import/client");
const remap = imp("remap@@/lib/import/client");
const confirmAction = imp("confirmAction@@/lib/import/client");
const rejectedRowViews = imp("rejectedRowViews@@/lib/import/client");
const outcomeSummary = imp("outcomeSummary@@/lib/import/client");
const commitFailureView = imp("commitFailureView@@/lib/import/client");
const displayValue = imp("displayValue@@/lib/import/client");
const browserStorage = imp("browserStorage@@/lib/import/client");
const recentImportWarning = imp("recentImportWarning@@/lib/import/client");
const rememberImportedFile = imp("rememberImportedFile@@/lib/import/client");

/**
 * components/routes/crud/[model]/import-dialog.tsx: the table's Import dialog. Choose a file, review
 * the preview (sample rows, editable mappings, every rejected row with its reasons), confirm the
 * valid rows, then see what was created and skipped. The rules live in lib/import/client.ts.
 */
export const writeImportDialog = () => code`
/** Radix Select needs a non-empty value for "ignore this column". */
const IGNORE = "__ignore__";

/**
 * Each step that shows a preview holds the file it was made from: confirming sends that file,
 * never one chosen later.
 */
type Step =
  | { name: "choose"; reading?: string; error?: string }
  | { name: "preview"; file: File; preview: ${ImportPreview}; refreshing: boolean; error?: string }
  | { name: "committing"; file: File; preview: ${ImportPreview} }
  | { name: "done"; outcome: ${ImportOutcome}; replayed: boolean }
  | { name: "failed"; file: File; preview: ${ImportPreview}; failure: ${CommitFailureView} };

function RejectedRows({ preview, rejected }: { preview: { fields: ${ImportPreview}["fields"]; rowLabel: string }; rejected: ${ImportPreview}["validation"]["rejected"] }) {
  const rows = ${rejectedRowViews}(rejected, preview.fields, preview.rowLabel);
  if (rows.length === 0) return null;
  return (
    <ul className="max-h-56 overflow-y-auto rounded border border-destructive/30 divide-y divide-border/50 text-xs" aria-label="Rejected rows">
      {rows.map((row) => (
        <li key={row.key} className="px-3 py-2">
          <p className="font-mono font-medium text-red-400">{row.title}</p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {row.issues.map((issue, i) => (
              <li key={i}>
                {issue.field && <span className="font-medium text-foreground">{issue.field}</span>}
                {issue.column && <span className="font-mono"> (column "{issue.column}")</span>}
                {issue.field || issue.column ? ": " : ""}
                {issue.message}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

function SetupInstructions({ setup }: { setup: string }) {
  return (
    <div className="space-y-2 text-sm">
      <p className="text-muted-foreground">
        Imports record each confirmed batch so a retried import never creates its records twice. Add this model to your
        Prisma schema, then run <code className="font-mono">npm run db:push</code> and <code className="font-mono">npm run db:generate</code>.
      </p>
      <pre className="max-h-48 overflow-auto rounded bg-secondary/40 p-3 text-xs font-mono">{setup}</pre>
      <${Button}
        variant="outline"
        size="sm"
        onClick={() => navigator.clipboard.writeText(setup).then(() => ${toast}.success("Copied the model"))}
      >
        <${Copy} className="w-3.5 h-3.5" />
        Copy model
      </${Button}>
    </div>
  );
}

export default function ImportDialog({
  info,
  onClose,
  onImported,
}: {
  info: ${ImportInfo};
  onClose: () => void;
  /** Called once records were created, so the table can reload. */
  onImported: () => void;
}) {
  const [mounted, setMounted] = ${useState}(false);
  ${useEffect}(() => setMounted(true), []);
  const [step, setStep] = ${useState}<Step>({ name: "choose" });
  // Advisory only: this file name was imported in this session within 24 hours.
  const [repeatWarning, setRepeatWarning] = ${useState}<string | null>(null);
  // One id per confirmation of one preview: retries resend it, a new preview gets a new one.
  const requestId = ${useRef}<string | null>(null);
  // Only the newest preview request may update the dialog.
  const previews = ${useRef}(${latestRequest}()).current;
  const model = info.model;

  const busy = step.name === "committing" || (step.name === "preview" && step.refreshing);

  async function preview(chosen: File, mappings?: ${ImportMapping}[]) {
    const isLatest = previews.next();
    requestId.current = null;
    setStep((s) => (s.name === "preview" ? { ...s, refreshing: true, error: undefined } : s));
    const res = await ${requestImportPreview}(model, chosen, mappings);
    if (!isLatest()) return;
    if (res.ok) {
      setStep({ name: "preview", file: chosen, preview: res.body, refreshing: false });
    } else {
      setStep((s) => (s.name === "preview" ? { ...s, refreshing: false, error: res.error } : { name: "choose", error: res.error }));
    }
  }

  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    const storage = ${browserStorage}();
    setRepeatWarning(storage ? ${recentImportWarning}(storage, info.sessionKey, chosen.name) : null);
    setStep({ name: "choose", reading: chosen.name });
    await preview(chosen);
  }

  async function confirm(file: File, current: ${ImportPreview}) {
    requestId.current ??= ${newImportRequestId}();
    setStep({ name: "committing", file, preview: current });
    const res = await ${requestImportCommit}(model, file, current, requestId.current);
    if (res.ok) {
      const storage = ${browserStorage}();
      if (storage) ${rememberImportedFile}(storage, info.sessionKey, file.name, model);
      setStep({ name: "done", outcome: res.body.outcome, replayed: res.body.status === "replayed" });
      onImported();
    } else {
      setStep({ name: "failed", file, preview: current, failure: ${commitFailureView}(res) });
    }
  }

  const close = () => {
    if (step.name !== "committing") onClose();
  };

  let body: React.ReactNode;
  let footer: React.ReactNode = null;

  if (info.ledgerSetup) {
    body = <SetupInstructions setup={info.ledgerSetup} />;
  } else if (step.name === "choose") {
    body = (
      <div className="space-y-3">
        <label className="flex flex-col items-center justify-center gap-2 rounded border border-dashed border-border p-8 text-sm cursor-pointer hover:bg-secondary/20">
          <${FileUp} className="w-6 h-6 text-muted-foreground" />
          <span className="font-medium">{step.reading ? \`Reading \${step.reading}…\` : "Choose a file to import"}</span>
          <span className="text-xs text-muted-foreground">{${describeLimits}(info.limits)}</span>
          <input
            type="file"
            accept=".csv,.json,text/csv,application/json"
            className="sr-only"
            onChange={(e) => {
              void choose(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {step.error && (
          <p role="alert" className="flex items-start gap-2 text-sm text-red-400">
            <${AlertCircle} className="w-4 h-4 mt-0.5 flex-shrink-0" />
            {step.error}
          </p>
        )}
        {info.skipped.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Never imported: {info.skipped.map((c) => \`\${c.label} (\${c.reason})\`).join(", ")}.
          </p>
        )}
      </div>
    );
  } else if (step.name === "done") {
    const summary = ${outcomeSummary}(step.outcome);
    body = (
      <div className="space-y-3">
        <div className="flex items-start gap-3">
          <${CheckCircle2} className="w-5 h-5 text-emerald-400 flex-shrink-0" />
          <div>
            <p className="font-medium text-sm">{summary.headline}</p>
            <p className="text-xs text-muted-foreground">
              {summary.detail}
              {step.replayed && " (This import had already been saved; nothing was imported twice.)"}
            </p>
          </div>
        </div>
        <RejectedRows preview={{ fields: info.fields, rowLabel: step.outcome.rowLabel }} rejected={step.outcome.skipped} />
      </div>
    );
    footer = (
      <${Button} onClick={onClose} className="flex-1">
        Done
      </${Button}>
    );
  } else {
    const current = step.preview;
    const file = step.file;
    const action = ${confirmAction}(current);
    const options = ${targetOptions}(current.fields);
    const validation = current.validation;
    body = (
      <div className="space-y-4">
        {repeatWarning && (
          <p role="status" className="flex items-start gap-2 rounded border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-400">
            <${AlertCircle} className="w-4 h-4 mt-0.5 flex-shrink-0" />
            {repeatWarning}
          </p>
        )}
        <p className="text-xs text-muted-foreground font-mono">
          {current.fileName} · {current.rowCount.toLocaleString("en-US")} {current.rowLabel.toLowerCase()}
          {current.rowCount === 1 ? "" : "s"}
        </p>

        <section className="space-y-2">
          <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground">Mappings</h3>
          <div className="space-y-1.5">
            {current.mappings.map((m) => (
              <div key={m.column} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
                <span className="font-mono truncate" title={m.column}>{m.column}</span>
                <span className="text-muted-foreground">→</span>
                <div>
                  <${Select}
                    value={${targetKey}(m.target) || IGNORE}
                    disabled={busy}
                    onValueChange={(key) => preview(file, ${remap}(current.mappings, m.column, ${targetFromKey}(key === IGNORE ? "" : key)))}
                  >
                    <${SelectTrigger} className="h-8 text-xs">
                      <${SelectValue} />
                    </${SelectTrigger}>
                    <${SelectContent}>
                      <${SelectItem} value={IGNORE}>Don't import</${SelectItem}>
                      {options.map((o) => (
                        <${SelectItem} key={o.key} value={o.key}>
                          {o.label}
                        </${SelectItem}>
                      ))}
                    </${SelectContent}>
                  </${Select}>
                  {m.note && <p className="mt-0.5 text-[11px] text-muted-foreground">{m.note}</p>}
                </div>
              </div>
            ))}
          </div>
          {validation.missingRequired.length > 0 && (
            <p className="text-xs text-red-400">
              No column is mapped to {validation.missingRequired
                .map((name) => current.fields.find((f) => f.name === name)?.label ?? name)
                .join(", ")}
              , which every record needs.
            </p>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
            First {current.sampleRows.length} {current.rowLabel.toLowerCase()}
            {current.sampleRows.length === 1 ? "" : "s"}
          </h3>
          <div className="overflow-x-auto rounded border border-border/50">
            <table className="w-full text-xs">
              <thead className="bg-secondary/20">
                <tr>
                  <th className="px-2 py-1.5 text-left font-mono text-muted-foreground">#</th>
                  {current.columns.map((c) => (
                    <th key={c} className="px-2 py-1.5 text-left font-mono text-muted-foreground whitespace-nowrap">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {current.sampleRows.map((row) => (
                  <tr key={row.number} className="border-t border-border/50">
                    <td className="px-2 py-1.5 font-mono text-muted-foreground">{row.number}</td>
                    {current.columns.map((c) => (
                      <td key={c} className="px-2 py-1.5 max-w-48 truncate" title={${displayValue}(row.values[c])}>
                        {${displayValue}(row.values[c])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
            {validation.validCount.toLocaleString("en-US")} ready · {validation.rejectedCount.toLocaleString("en-US")} rejected
          </h3>
          <RejectedRows preview={current} rejected={validation.rejected} />
        </section>

        {step.name === "preview" && step.error && (
          <p role="alert" className="flex items-start gap-2 text-sm text-red-400">
            <${AlertCircle} className="w-4 h-4 mt-0.5 flex-shrink-0" />
            {step.error}
          </p>
        )}

        {step.name === "failed" && (
          <div role="alert" className="space-y-2 rounded border border-destructive/30 bg-destructive/5 p-3">
            <p className="flex items-center gap-2 text-sm font-medium text-red-400">
              <${AlertCircle} className="w-4 h-4" />
              {step.failure.title}
            </p>
            {step.failure.setup ? <SetupInstructions setup={step.failure.setup} /> : <p className="text-sm text-muted-foreground">{step.failure.message}</p>}
          </div>
        )}

        <p className="text-xs text-muted-foreground">{action.note}</p>
      </div>
    );

    footer =
      step.name === "failed" && step.failure.canRetry ? (
        <${Button} onClick={() => confirm(file, current)} className="flex-1">
          Try again
        </${Button}>
      ) : step.name === "failed" && step.failure.canReview ? (
        <${Button} variant="outline" onClick={() => preview(file, current.mappings)} className="flex-1">
          Preview again
        </${Button}>
      ) : step.name === "failed" ? null : (
        <${Button} onClick={() => confirm(file, current)} disabled={!action.enabled || busy} className="flex-1">
          {(step.name === "committing" || (step.name === "preview" && step.refreshing)) && <${Loader2} className="w-3.5 h-3.5 animate-spin" />}
          {action.label}
        </${Button}>
      );
  }

  const overlay = (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60" onClick={close}>
      <${Card}
        role="dialog"
        aria-modal="true"
        aria-label={\`Import into \${model}\`}
        className="p-6 max-w-3xl w-full mx-4 max-h-[90vh] flex flex-col shadow-2xl bg-background"
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <p className="font-semibold text-sm">Import into {model}</p>
          <${Button} variant="ghost" size="icon-sm" onClick={close} disabled={step.name === "committing"} aria-label="Close">
            <${X} className="w-4 h-4" />
          </${Button}>
        </div>
        <div className="overflow-y-auto flex-1 pr-1">{body}</div>
        <div className="flex gap-3 mt-5">
          {footer}
          {step.name !== "done" && (
            <${Button} variant="ghost" onClick={close} disabled={step.name === "committing"} className="flex-1">
              {step.name === "preview" || step.name === "failed" ? "Cancel" : "Close"}
            </${Button}>
          )}
        </div>
      </${Card}>
    </div>
  );

  if (!mounted) return null;
  return ${createPortal}(overlay, document.body);
}
`.toString({ prefix: '"use client";' });

export default writeImportDialog;
