import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react")
const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const createPortal = imp("createPortal@react-dom")
const AlertCircle = imp("AlertCircle@lucide-react")
const AlertTriangle = imp("AlertTriangle@lucide-react")
const Download = imp("Download@lucide-react")
const Loader2 = imp("Loader2@lucide-react")
const notify = imp("notify@@/lib/notify")
const cn = imp("cn@@/lib/utils")
const Button = imp("Button@@/components/ui/button")
const Card = imp("Card@@/components/ui/card")
const Checkbox = imp("Checkbox@@/components/ui/checkbox")
const useSchemas = imp("useSchemas@@/query/hooks/use-schemas")
const buildExportSchema = imp("buildExportSchema@@/lib/export/columns")
const findExportSource = imp("findExportSource@@/lib/export/columns")
const UUID_SUFFIX_LENGTH = imp("UUID_SUFFIX_LENGTH@@/lib/export/values")
const ExportFormat = imp("t:ExportFormat@@/lib/export/request")
const ExportColumnMode = imp("t:ExportColumnMode@@/lib/export/columns")
const previewExport = imp("previewExport@@/lib/export/download")
const downloadExport = imp("downloadExport@@/lib/export/download")
const ExportRequestError = imp("ExportRequestError@@/lib/export/download")
const ExportListState = imp("t:ExportListState@@/lib/export/download")
const ExportChoice = imp("t:ExportChoice@@/lib/export/download")
const ExportTarget = imp("t:ExportTarget@@/lib/export/download")
const modelExportTarget = imp("modelExportTarget@@/lib/export/download")
const ExportSource = imp("t:ExportSource@@/lib/export/columns")

export const writeExportDialog = () => code`
const FORMATS: { value: ${ExportFormat}; label: string }[] = [
  { value: "csv", label: "CSV" },
  { value: "json", label: "JSON" },
  { value: "xlsx", label: "Excel (XLSX)" },
];

type Phase = "options" | "checking" | "confirm-empty" | "generating";

interface ExportFailure {
  message: string;
  /** XLSX refusals: the same export works as CSV or JSON. */
  offerTextFormats: boolean;
}

/**
 * Exports the list's current result (filters, search, sort and shown columns, in the table's
 * order) as CSV, JSON or XLSX, or every authorized field with "All fields". The page size never
 * matters: the export holds every matching row, up to the server's limit.
 * Checks the result first: an over-limit result is refused before anything is generated, and an
 * empty one asks for confirmation. The download starts only once the whole file is ready.
 */
export function SourceExportDialog({
  target,
  source,
  list,
  onClose,
}: {
  /** Where the export is requested (a model's or a view's route), and the name it is shown with. */
  target: ${ExportTarget};
  /** What it can export; null while it loads. */
  source: ${ExportSource} | null;
  list: ${ExportListState};
  onClose: () => void;
}) {
  const [mounted, setMounted] = ${useState}(false);
  ${useEffect}(() => setMounted(true), []);

  const [format, setFormat] = ${useState}<${ExportFormat}>("csv");
  const [columns, setColumns] = ${useState}<${ExportColumnMode}>("visible");
  const [uuidSuffix, setUuidSuffix] = ${useState}(true);
  const [phase, setPhase] = ${useState}<Phase>("options");
  const [failure, setFailure] = ${useState}<ExportFailure | null>(null);

  // "Visible" is what the table shows, in its order (its Columns control), else the model's defaults.
  const shown = list.columns && list.columns.length > 0 ? new Set(list.columns) : null;
  const isShown = (column: { key: string; visible: boolean }) => (shown ? shown.has(column.key) : column.visible);
  const visibleCount = source?.columns.filter(isShown).length ?? 0;
  const allCount = source?.columns.length ?? 0;
  const hasUuidColumns = !!source?.columns.some((c) => c.type === "uuid" && (columns === "all" || isShown(c)));

  const busy = phase === "checking" || phase === "generating";

  const fail = (err: unknown) => {
    const offerTextFormats = err instanceof ${ExportRequestError} && (err.code === "cell-too-large" || err.code === "format-row-limit");
    setFailure({ message: err instanceof Error && err.message ? err.message : "Export failed", offerTextFormats });
    setPhase("options");
  };

  const generate = async (choice: ${ExportChoice}) => {
    setPhase("generating");
    try {
      const { rows } = await ${downloadExport}(target, list, choice);
      ${notify}.success(\`Exported \${rows.toLocaleString()} \${rows === 1 ? "record" : "records"}\`);
      onClose();
    } catch (err) {
      fail(err);
    }
  };

  const start = async (choice: ${ExportChoice}) => {
    setFailure(null);
    setPhase("checking");
    try {
      const { matching, limit } = await ${previewExport}(target, list, choice);
      if (matching > limit) {
        setFailure({
          message: \`\${matching.toLocaleString()} records match, but an export can contain at most \${limit.toLocaleString()}. Refine the filters and try again.\`,
          offerTextFormats: false,
        });
        setPhase("options");
      } else if (matching === 0) {
        setPhase("confirm-empty");
      } else {
        await generate(choice);
      }
    } catch (err) {
      fail(err);
    }
  };

  const choice: ${ExportChoice} = { format, columns, uuidSuffix };
  const retryAs = (next: ${ExportFormat}) => {
    setFormat(next);
    void start({ ...choice, format: next });
  };

  const optionButton = (selected: boolean) =>
    ${cn}(
      "flex-1 rounded border px-3 py-2 text-xs font-mono transition-colors",
      selected ? "border-primary/50 bg-primary/10 text-primary" : "border-border/60 text-muted-foreground hover:bg-accent/30",
    );

  const overlay = (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60" role="dialog" aria-modal="true" aria-labelledby="export-dialog-title">
      <${Card} className="p-6 max-w-md w-full mx-4 shadow-2xl bg-background space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-primary/10 border border-primary/30 flex items-center justify-center">
            <${Download} className="w-4 h-4 text-primary" />
          </div>
          <div>
            <p id="export-dialog-title" className="font-semibold text-sm">Export {target.name}</p>
            <p className="text-xs text-muted-foreground">Every record matching the current filters, search and sort, across all pages.</p>
          </div>
        </div>

        <fieldset className="space-y-2" disabled={busy}>
          <legend className="text-xs font-mono uppercase tracking-wider text-muted-foreground mb-2">Format</legend>
          <div className="flex gap-2">
            {FORMATS.map((f) => (
              <button key={f.value} type="button" className={optionButton(format === f.value)} onClick={() => setFormat(f.value)}>
                {f.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-2" disabled={busy}>
          <legend className="text-xs font-mono uppercase tracking-wider text-muted-foreground mb-2">Columns</legend>
          <div className="flex gap-2">
            <button type="button" className={optionButton(columns === "visible")} onClick={() => setColumns("visible")}>
              Visible ({visibleCount})
            </button>
            <button type="button" className={optionButton(columns === "all")} onClick={() => setColumns("all")}>
              All fields ({allCount})
            </button>
          </div>
        </fieldset>

        <div className="space-y-1.5">
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <${Checkbox} checked={uuidSuffix} disabled={busy} onCheckedChange={(checked) => setUuidSuffix(checked === true)} />
            Only the last characters of UUIDs?
          </label>
          {uuidSuffix && (
            <p className="text-xs text-muted-foreground pl-6">
              UUID columns{hasUuidColumns ? "" : " (none in this export)"} keep only their last {${UUID_SUFFIX_LENGTH}} characters.
              Different IDs can end the same way; uncheck this to export full UUIDs.
            </p>
          )}
        </div>

        {phase === "confirm-empty" && (
          <div className="flex items-start gap-2 rounded border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-500">
            <${AlertTriangle} className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>No records match the current filters. The file will contain no records{format === "json" ? " (an empty array)" : ", only the column headers"}.</span>
          </div>
        )}

        {failure && (
          <div className="space-y-2 rounded border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-red-400" role="alert">
            <div className="flex items-start gap-2">
              <${AlertCircle} className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{failure.message}</span>
            </div>
            {failure.offerTextFormats && (
              <div className="flex gap-2 pl-6">
                <${Button} size="sm" variant="outline" onClick={() => retryAs("csv")}>Export as CSV</${Button}>
                <${Button} size="sm" variant="outline" onClick={() => retryAs("json")}>Export as JSON</${Button}>
              </div>
            )}
          </div>
        )}

        <div className="flex gap-3">
          {phase === "confirm-empty" ? (
            <${Button} onClick={() => void generate(choice)} className="flex-1">
              <${Download} className="w-3.5 h-3.5" />
              Download empty file
            </${Button}>
          ) : (
            <${Button} onClick={() => void start(choice)} disabled={busy || !source} className="flex-1">
              {busy ? <${Loader2} className="w-3.5 h-3.5 animate-spin" /> : <${Download} className="w-3.5 h-3.5" />}
              {phase === "checking" ? "Checking…" : phase === "generating" ? "Generating file…" : "Export"}
            </${Button}>
          )}
          <${Button} variant="ghost" onClick={onClose} disabled={phase === "generating"} className="flex-1">
            Cancel
          </${Button}>
        </div>
      </${Card}>
    </div>
  );

  if (!mounted) return null;
  return ${createPortal}(overlay, document.body);
}

/** A model's export: its authorized columns from the schema, through /api/export/[model]. */
export default function ExportDialog({ model, list, onClose }: { model: string; list: ${ExportListState}; onClose: () => void }) {
  const { data: schemaData } = ${useSchemas}();
  const source = ${useMemo}(
    () => (schemaData ? ${findExportSource}(${buildExportSchema}(schemaData), model) : null),
    [schemaData, model],
  );
  const target = ${useMemo}(() => ${modelExportTarget}(model), [model]);
  return <SourceExportDialog target={target} source={source} list={list} onClose={onClose} />;
}
`.toString({ prefix: '"use client";' });

export default writeExportDialog;
