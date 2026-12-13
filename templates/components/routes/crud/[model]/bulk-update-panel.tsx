import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react")
const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const useRef = imp("useRef@react")
const createPortal = imp("createPortal@react-dom")
const AlertCircle = imp("AlertCircle@lucide-react")
const Loader2 = imp("Loader2@lucide-react")
const PencilLine = imp("PencilLine@lucide-react")
const Plus = imp("Plus@lucide-react")
const X = imp("X@lucide-react")
const cn = imp("cn@@/lib/utils")
const notify = imp("notify@@/lib/notify")
const Button = imp("Button@@/components/ui/button")
const Card = imp("Card@@/components/ui/card")
const Checkbox = imp("Checkbox@@/components/ui/checkbox")
const Input = imp("Input@@/components/ui/input")
const Select = imp("Select@@/components/ui/select")
const SelectContent = imp("SelectContent@@/components/ui/select")
const SelectItem = imp("SelectItem@@/components/ui/select")
const SelectTrigger = imp("SelectTrigger@@/components/ui/select")
const SelectValue = imp("SelectValue@@/components/ui/select")
const useSchemas = imp("useSchemas@@/query/hooks/use-schemas")
const useCrudBulkPreview = imp("useCrudBulkPreview@@/query/hooks/use-crud")
const useCrudBulkUpdate = imp("useCrudBulkUpdate@@/query/hooks/use-crud")
const buildFilterSchema = imp("buildFilterSchema@@/lib/crud/resolve-filters")
const findModelConfig = imp("findModelConfig@@/lib/crud/resolve-filters")
const ModelBulkConfig = imp("t:ModelBulkConfig@@/lib/crud/bulk-update")
const BulkField = imp("t:BulkField@@/lib/crud/bulk-update")
const BulkFieldIssue = imp("t:BulkFieldIssue@@/lib/crud/bulk-update")
const BulkReview = imp("t:BulkReview@@/lib/crud/bulk-records")
const BulkCommitResult = imp("t:BulkCommitResult@@/lib/crud/bulk-records")
const BulkConflict = imp("t:BulkConflict@@/lib/crud/bulk-records")
const BulkTarget = imp("t:BulkTarget@@/lib/crud/bulk-records")
const BulkRequest = imp("t:BulkRequest@@/lib/crud/bulk-records")
const BulkDraftField = imp("t:BulkDraftField@@/lib/crud/bulk-draft")
const BulkDraftAction = imp("t:BulkDraftAction@@/lib/crud/bulk-draft")
const bulkActionsFor = imp("bulkActionsFor@@/lib/crud/bulk-draft")
const initialBulkText = imp("initialBulkText@@/lib/crud/bulk-draft")
const bulkAssignments = imp("bulkAssignments@@/lib/crud/bulk-draft")
const bulkTargetFilter = imp("bulkTargetFilter@@/lib/crud/bulk-draft")
const browserTimeZone = imp("browserTimeZone@@/lib/crud/bulk-draft")
const groupBulkIssues = imp("groupBulkIssues@@/lib/crud/bulk-draft")
const describeBulkValue = imp("describeBulkValue@@/lib/crud/bulk-draft")
const describeProposedChange = imp("describeProposedChange@@/lib/crud/bulk-draft")
const describeFilter = imp("describeFilter@@/lib/crud/bulk-draft")
const bulkOverrideAssignments = imp("bulkOverrideAssignments@@/lib/crud/bulk-draft")
const withoutFieldOverrides = imp("withoutFieldOverrides@@/lib/crud/bulk-draft")
const remainingIds = imp("remainingIds@@/lib/crud/bulk-draft")
const isDefiniteRefusal = imp("isDefiniteRefusal@@/lib/crud/bulk-draft")
const bulkOutcomeRows = imp("bulkOutcomeRows@@/lib/crud/bulk-draft")
const storedDifferenceNote = imp("storedDifferenceNote@@/lib/crud/bulk-draft")
const BulkOutcomeRow = imp("t:BulkOutcomeRow@@/lib/crud/bulk-draft")
const BulkDraftOverride = imp("t:BulkDraftOverride@@/lib/crud/bulk-draft")
const BulkDraftOverrides = imp("t:BulkDraftOverrides@@/lib/crud/bulk-draft")
const FilterGroupEditor = imp("FilterGroupEditor@./filter-bar")

// The Bulk Update panel, opened from "Update selected" (the table's checked records) or "Update by
// filter" (its own copy of the table's filters). The admin picks fields and values, reviews the
// exact records and counts the server reports, then confirms; the draft lives in the open panel.
export const writeBulkUpdatePanel = () => code`
/** Radix Select requires non-empty string values. */
const NO_FIELD = "__acaraje_no_field__";

const EXCLUSION_TEXT = { missing: "no longer exists", "not-matching": "no longer matches the filter" } as const;

/** One field's value control, by the field's kind. */
function ValueInput({ field, text, onChange, invalid }: { field: ${BulkField}; text: string; onChange: (text: string) => void; invalid: boolean }) {
  const className = ${cn}("h-8 text-xs font-mono", invalid && "border-destructive/60");
  if (field.kind === "boolean" || field.kind === "enum") {
    const options = field.kind === "boolean" ? ["true", "false"] : (field.enumValues ?? []);
    return (
      <${Select} value={text} onValueChange={onChange}>
        <${SelectTrigger} className={${cn}(className, "w-48")} aria-label={field.label + " value"}>
          <${SelectValue} />
        </${SelectTrigger}>
        <${SelectContent}>
          {options.map((option) => (
            <${SelectItem} key={option} value={option}>
              {option}
            </${SelectItem}>
          ))}
        </${SelectContent}>
      </${Select}>
    );
  }
  if (field.color) {
    return (
      <div className="flex items-center gap-2">
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(text) ? text : "#000000"} onChange={(e) => onChange(e.target.value)} className="h-8 w-10 rounded border border-border bg-transparent" aria-label={field.label + " color"} />
        <${Input} value={text} onChange={(e) => onChange(e.target.value)} className={${cn}(className, "w-32")} aria-label={field.label + " value"} />
      </div>
    );
  }
  const type = field.kind === "date" ? "date" : field.kind === "datetime" ? "datetime-local" : "text";
  const numeric = ["int", "bigint", "float", "decimal"].includes(field.kind);
  return (
    <${Input}
      type={type}
      inputMode={numeric ? "decimal" : undefined}
      step={field.kind === "datetime" ? 1 : undefined}
      value={text}
      onChange={(e) => onChange(e.target.value)}
      placeholder={field.kind === "string" ? "Empty text" : undefined}
      className={${cn}(className, "w-64")}
      aria-label={field.label + " value"}
    />
  );
}

function Problems({ messages }: { messages: string[] }) {
  if (messages.length === 0) return null;
  return (
    <div className="flex items-start gap-3 px-4 py-3 rounded border border-destructive/30 bg-destructive/5 text-red-400 text-sm">
      <${AlertCircle} className="w-4 h-4 mt-0.5 flex-shrink-0" />
      <div className="space-y-1">
        {messages.map((message, i) => (
          <p key={i} className="text-xs">
            {message}
          </p>
        ))}
      </div>
    </div>
  );
}

function Count({ label, value, tone }: { label: string; value: number; tone?: "primary" | "muted" | "warn" }) {
  return (
    <div className={${cn}("rounded border px-3 py-2", tone === "primary" ? "border-primary/40 bg-primary/5" : tone === "warn" ? "border-amber-500/40 bg-amber-500/5" : "border-border/60")}>
      <p className="text-lg font-semibold font-mono">{value}</p>
      <p className="text-[11px] text-muted-foreground">{label}</p>
    </div>
  );
}

/** The review: what will be written, to which records, and what is left as it is. */
function ReviewSummary({ review, fields, conflicts }: { review: ${BulkReview}; fields: ${BulkField}[]; conflicts: Map<string, ${BulkConflict}> }) {
  const labelOf = (name: string) => fields.find((f) => f.name === name)?.label ?? name;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-2">
        <Count label="targeted" value={review.counts.target} />
        <Count label="will change" value={review.counts.change} tone="primary" />
        <Count label="already match" value={review.counts.match} />
        <Count label="excluded" value={review.counts.excluded} tone={review.counts.excluded > 0 ? "warn" : undefined} />
      </div>

      <div className="space-y-1">
        <p className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Changes</p>
        <ul className="text-sm space-y-0.5">
          {review.changes.map((change) => (
            <li key={change.field}>
              <span className="font-medium">{change.label}</span> <span className="text-muted-foreground">{${describeProposedChange}(change)}</span>
            </li>
          ))}
        </ul>
      </div>

      {review.excluded.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Excluded</p>
          <ul className="text-xs font-mono space-y-0.5">
            {review.excluded.map((e) => (
              <li key={e.id}>
                #{e.id} {EXCLUSION_TEXT[e.reason]}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="rounded border border-border/50 max-h-72 overflow-auto">
        <table className="w-full text-xs font-mono">
          <thead className="sticky top-0 bg-secondary/40 text-muted-foreground">
            <tr>
              <th className="text-left px-3 py-2 font-medium">Record</th>
              {review.changes.map((change) => (
                <th key={change.field} className="text-left px-3 py-2 font-medium">
                  {change.label}
                </th>
              ))}
              <th className="text-left px-3 py-2 font-medium">Result</th>
            </tr>
          </thead>
          <tbody>
            {review.rows.map((row) => {
              const conflict = conflicts.get(row.id);
              return (
                <tr key={row.id} className={${cn}("border-t border-border/30", conflict && "bg-destructive/10")}>
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    #{row.id}
                    {row.label && <span className="text-muted-foreground"> {row.label}</span>}
                  </td>
                  {review.changes.map((change) => {
                    const changes = row.changes.includes(change.field);
                    const own = change.field in row.proposed && row.proposed[change.field] !== change.value;
                    return (
                      <td key={change.field} className="px-3 py-1.5 whitespace-nowrap">
                        <span className={changes ? "text-muted-foreground line-through" : undefined}>{${describeBulkValue}(row.current[change.field])}</span>
                        {changes && (
                          <span className="text-primary">
                            {" "}→ {${describeBulkValue}(row.proposed[change.field])}
                            {own && <span className="text-muted-foreground"> (this record's own)</span>}
                          </span>
                        )}
                        {!(change.field in row.proposed) && <span className="text-muted-foreground"> (kept)</span>}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    {conflict ? (
                      <span className="text-red-400">{conflict.message}</span>
                    ) : row.changes.length > 0 ? (
                      "changes " + row.changes.map(labelOf).join(", ")
                    ) : (
                      <span className="text-muted-foreground">already matches</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {review.rows.length === 0 && (
              <tr>
                <td colSpan={review.changes.length + 2} className="px-3 py-6 text-center text-muted-foreground">
                  No records are targeted.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const SHARED = "__acaraje_shared__";

/** A record that paused the attempt: why, its latest values, and what the admin does about it. */
function ConflictRow({
  conflict,
  label,
  fields,
  excluded,
  onExclude,
  overrides,
  onOverride,
}: {
  conflict: ${BulkConflict};
  label?: string;
  /** The fields the draft changes. */
  fields: ${BulkField}[];
  excluded: boolean;
  onExclude: (excluded: boolean) => void;
  overrides: Record<string, ${BulkDraftOverride}>;
  onOverride: (field: string, override: ${BulkDraftOverride} | null) => void;
}) {
  const fixable = conflict.reason !== "missing" && conflict.reason !== "not-matching";
  return (
    <div className={${cn}("rounded border p-3 space-y-2", excluded ? "border-border/40 opacity-60" : "border-destructive/40 bg-destructive/5")}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm">
          <span className="font-mono">#{conflict.id}</span>
          {label && <span className="text-muted-foreground"> {label}</span>}
          <span className="text-red-400"> {conflict.message}</span>
        </p>
        <label className="flex items-center gap-2 text-xs whitespace-nowrap">
          <${Checkbox} checked={excluded} onCheckedChange={(checked) => onExclude(checked === true)} />
          Exclude this record
        </label>
      </div>
      {conflict.fields && (
        <ul className="text-xs font-mono space-y-0.5">
          {conflict.fields.map((f) => (
            <li key={f.field}>
              {fields.find((field) => field.name === f.field)?.label ?? f.field}: reviewed {${describeBulkValue}(f.reviewed)}, now{" "}
              <span className="text-foreground">{${describeBulkValue}(f.latest)}</span>, proposed {${describeBulkValue}(f.proposed)}
            </li>
          ))}
        </ul>
      )}
      {fixable && !excluded && (
        <div className="space-y-1.5">
          {fields.map((field) => {
            const override = overrides[field.name];
            return (
              <div key={field.name} className="flex flex-wrap items-center gap-2">
                <span className="w-36 truncate text-xs">{field.label}</span>
                <${Select}
                  value={override?.action ?? SHARED}
                  onValueChange={(action) =>
                    onOverride(field.name, action === SHARED ? null : { action: action as ${BulkDraftOverride}["action"], text: override?.text ?? "" })
                  }
                >
                  <${SelectTrigger} className="h-7 w-40 text-xs" aria-label={"#" + conflict.id + " " + field.label}>
                    <${SelectValue} />
                  </${SelectTrigger}>
                  <${SelectContent}>
                    <${SelectItem} value={SHARED}>Shared value</${SelectItem}>
                    <${SelectItem} value="set">Its own value</${SelectItem}>
                    {field.nullable && <${SelectItem} value="clear">Clear (NULL)</${SelectItem}>}
                    <${SelectItem} value="keep">Leave unchanged</${SelectItem}>
                  </${SelectContent}>
                </${Select}>
                {override?.action === "set" && (
                  <ValueInput field={field} text={override.text} onChange={(text) => onOverride(field.name, { action: "set", text })} invalid={false} />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const OUTCOME_TONE = { updated: "text-primary", matching: "text-muted-foreground", excluded: "text-amber-400" } as const;

/** After a committed update: what happened to every record it addressed. */
function OutcomeSummary({ rows, mode, note }: { rows: ${BulkOutcomeRow}[]; mode: "selected" | "filter"; note: string | null }) {
  const count = (outcome: ${BulkOutcomeRow}["outcome"]) => rows.filter((row) => row.outcome === outcome).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <Count label="updated" value={count("updated")} tone="primary" />
        <Count label="already matched" value={count("matching")} />
        <Count label="excluded" value={count("excluded")} tone={count("excluded") > 0 ? "warn" : undefined} />
      </div>
      {note && (
        <div className="space-y-1 rounded border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs">
          <p>{note}</p>
          <ul className="font-mono space-y-0.5">
            {rows.filter((row) => row.stored).map((row) => (
              <li key={row.id}>#{row.id} {row.stored!.join("; ")}</li>
            ))}
          </ul>
        </div>
      )}
      <details className="rounded border border-border/50">
        <summary className="cursor-pointer px-3 py-2 text-xs font-mono text-muted-foreground">Each record ({rows.length})</summary>
        <ul className="max-h-72 overflow-auto px-3 pb-2 text-xs font-mono space-y-0.5">
          {rows.map((row) => (
            <li key={row.outcome + row.id}>
              #{row.id}
              {row.label && <span className="text-muted-foreground"> {row.label}</span>} <span className={OUTCOME_TONE[row.outcome]}>{row.detail}</span>
              {row.stored && <span className="text-amber-400"> ({row.stored.join("; ")})</span>}
            </li>
          ))}
        </ul>
      </details>
      {mode === "selected" && count("excluded") > 0 && (
        <p className="text-xs text-muted-foreground">Updated and matching records were cleared from the selection; excluded ones stay selected.</p>
      )}
    </div>
  );
}

export interface BulkUpdatePanelProps {
  model: string;
  /** "selected": the checked records; "filter": the panel's own copy of \`filters\`. */
  mode: "selected" | "filter";
  selectedIds: string[];
  /** The table's active filters, copied when the panel opens. */
  filters: Crud.FilterGroup;
  config: ${ModelBulkConfig};
  /** After a committed update; the list is already being refreshed. */
  onUpdated: (result: Extract<${BulkCommitResult}, { status: "updated" }>) => void;
  /** Reloads the table's records, after an update whose outcome couldn't be verified. */
  onReload: () => void;
  onClose: () => void;
}

export default function BulkUpdatePanel({ model, mode, selectedIds, filters, config, onUpdated, onReload, onClose }: BulkUpdatePanelProps) {
  const [mounted, setMounted] = ${useState}(false);
  ${useEffect}(() => setMounted(true), []);

  const { data: schemaData } = ${useSchemas}();
  const filterSchema = ${useMemo}(() => (schemaData ? ${buildFilterSchema}(schemaData) : null), [schemaData]);
  const filterModel = filterSchema ? ${findModelConfig}(filterSchema, model) : null;

  const fields = config.fields;
  const [draft, setDraft] = ${useState}<${BulkDraftField}[]>([]);
  // Copied once: editing it never changes the table's own filters.
  const [filterDraft, setFilterDraft] = ${useState}<Crud.FilterGroup>(() => structuredClone(filters));
  const [stage, setStage] = ${useState}<"edit" | "review" | "resolve" | "done">("edit");
  const [outcome, setOutcome] = ${useState}<${BulkOutcomeRow}[]>([]);
  const [storedNote, setStoredNote] = ${useState}<string | null>(null);
  // One confirmation sends one request, even before the disabled button re-renders.
  const submitting = ${useRef}(false);
  // After a paused attempt: the ids its review fixed (every retry stays within them), the records
  // the admin excluded, and the values some records get instead of the shared ones.
  const [fixedIds, setFixedIds] = ${useState}<string[] | null>(null);
  const [excludedIds, setExcludedIds] = ${useState}<ReadonlySet<string>>(new Set());
  const [overrides, setOverrides] = ${useState}<${BulkDraftOverrides}>({});
  const [review, setReview] = ${useState}<${BulkReview} | null>(null);
  // The request the review answers: Confirm sends exactly this, never the form as it is later.
  const [reviewedRequest, setReviewedRequest] = ${useState}<${BulkRequest} | null>(null);
  const [issues, setIssues] = ${useState}<${BulkFieldIssue}[]>([]);
  const [notice, setNotice] = ${useState}<string | null>(null);
  const [conflicts, setConflicts] = ${useState}<${BulkConflict}[]>([]);
  const [wholeTableConfirmed, setWholeTableConfirmed] = ${useState}(false);

  const previewMutation = ${useCrudBulkPreview}(model);
  const commitMutation = ${useCrudBulkUpdate}(model);
  const pending = previewMutation.isPending || commitMutation.isPending;

  /**
   * The request as the draft stands, with these records excluded, within \`fixed\` (the ids a
   * reviewed attempt fixed) when set.
   */
  const requestFor = (excluded: ReadonlySet<string>, fixed: string[] | null = fixedIds): ${BulkRequest} => {
    const target: ${BulkTarget} =
      mode === "selected"
        ? { mode: "selected", ids: ${remainingIds}(fixed ?? selectedIds, excluded) }
        : { mode: "filter", filters: ${bulkTargetFilter}(filterDraft), ...(fixed ? { within: ${remainingIds}(fixed, excluded) } : {}) };
    const own = ${bulkOverrideAssignments}(fields, draft, overrides, excluded);
    return { target, changes: ${bulkAssignments}(fields, draft), timeZone: ${browserTimeZone}(), ...(own ? { overrides: own } : {}) };
  };

  // The request the form would send now, for a review that arrives later to compare with.
  const currentRequest = ${useRef}(() => requestFor(excludedIds));
  currentRequest.current = () => requestFor(excludedIds);
  const draftChangedSince = (request: ${BulkRequest}) => JSON.stringify(currentRequest.current()) !== JSON.stringify(request);

  /** A changed filter is a new target: the paused attempt's ids, exclusions and overrides go. */
  const changeFilter = (next: Crud.FilterGroup) => {
    setFilterDraft(next);
    setFixedIds(null);
    setExcludedIds(new Set());
    setOverrides({});
  };
  const removeField = (index: number) => {
    setOverrides(${withoutFieldOverrides}(overrides, draft[index].field));
    setDraft(draft.filter((_, i) => i !== index));
  };
  const setOverride = (id: string, field: string, override: ${BulkDraftOverride} | null) => {
    const own = { ...(overrides[id] ?? {}) };
    if (override) own[field] = override;
    else delete own[field];
    setOverrides({ ...overrides, [id]: own });
  };
  const setExcluded = (id: string, excluded: boolean) => {
    const next = new Set(excludedIds);
    if (excluded) next.add(id);
    else next.delete(id);
    setExcludedIds(next);
  };

  const unused = fields.filter((f) => !draft.some((d) => d.field === f.name));
  const fieldOf = (name: string) => fields.find((f) => f.name === name)!;
  const { byField, general } = ${groupBulkIssues}(issues);

  const updateDraft = (index: number, next: Partial<${BulkDraftField}>) => setDraft(draft.map((d, i) => (i === index ? { ...d, ...next } : d)));
  const addField = (name: string) => {
    const field = fieldOf(name);
    setDraft([...draft, { field: name, action: "set", text: ${initialBulkText}(field) }]);
  };

  /** Asks the server for a fresh review of the draft as it is now (with these records excluded). */
  const runPreview = async (excluded: ReadonlySet<string> = excludedIds, fixed: string[] | null = fixedIds): Promise<void> => {
    setIssues([]);
    setNotice(null);
    setWholeTableConfirmed(false);
    const request = requestFor(excluded, fixed);
    let result;
    try {
      result = await previewMutation.mutateAsync(request);
    } catch (err) {
      if (draftChangedSince(request)) return discardStaleReview();
      setIssues([{ message: err instanceof Error && err.message ? err.message : "The review couldn't be loaded. Try again." }]);
      setStage("edit");
      return;
    }
    // The form changed while the review loaded: the answer is about a draft that no longer exists.
    if (draftChangedSince(request)) return discardStaleReview();
    if (result.status === "ready") {
      // A fresh review: the paused attempt's conflicts are behind it.
      setConflicts([]);
      setReview(result.review);
      setReviewedRequest(request);
      setStage("review");
      return;
    }
    // A record's own value that can't be used is fixed where it was entered.
    setStage(result.status === "invalid" && result.issues.some((issue) => issue.id) && conflicts.length > 0 ? "resolve" : "edit");
    if (result.status === "invalid") setIssues(result.issues);
    else if (result.status === "oversized") setIssues([{ message: result.message }]);
    else setIssues([{ message: result.reason }]);
  };

  /**
   * Reviews the update again without leaving the records \`review\` fixed: a record that started
   * matching the filter since is never pulled in. Only a new filter is a new target.
   */
  const reviewAgainWithin = (review: ${BulkReview}) => {
    const fixed = fixedIds ?? review.ids;
    setFixedIds(fixed);
    return runPreview(excludedIds, fixed);
  };

  const discardStaleReview = () => {
    setNotice("The update changed while its review was loading, so that review was discarded. Review it again.");
  };

  const confirm = async () => {
    if (!review || !reviewedRequest || submitting.current) return;
    submitting.current = true;
    try {
      await submit(review, reviewedRequest);
    } finally {
      submitting.current = false;
    }
  };

  const submit = async (review: ${BulkReview}, request: ${BulkRequest}) => {
    setNotice(null);
    const reviewed = {
      ids: review.ids,
      ...(review.today ? { today: review.today } : {}),
      current: Object.fromEntries(review.rows.map((row) => [row.id, row.current])),
    };
    let result: ${BulkCommitResult};
    try {
      result = await commitMutation.mutateAsync({ ...request, reviewed });
    } catch (err) {
      if (${isDefiniteRefusal}(err)) {
        // The server refused it: nothing was written.
        setNotice(err instanceof Error && err.message ? err.message : "The update was refused. Try again.");
        return;
      }
      // No answer: the update may or may not have been saved. The reviewed values can't be trusted
      // any more, so the records are reloaded and reviewed afresh before anything is sent again.
      setReview(null);
      onReload();
      await reviewAgainWithin(review);
      setNotice(
        "The update's outcome couldn't be verified: it may or may not have been saved. The records were reloaded; review the remaining differences before confirming again.",
      );
      return;
    }
    switch (result.status) {
      case "updated":
        ${notify}.success({
          title:
            "Updated " + result.counts.updated + (result.counts.updated === 1 ? " record" : " records") +
            (result.counts.match > 0 ? "; " + result.counts.match + " already matched" : ""),
          // A bulk update has no Undo. When its audit event kept the changed values, each record's
          // part of it can be reverted from that record's History.
          ...(result.revertible && result.counts.updated > 0
            ? { description: "To reverse it for a record, open the record and use History → Revert." }
            : {}),
        });
        setOutcome(${bulkOutcomeRows}(review, result, excludedIds));
        setStoredNote(${storedDifferenceNote}(result));
        setStage("done");
        onUpdated(result);
        return;
      case "date-changed":
        await reviewAgainWithin(review);
        setNotice("Current date is now " + result.today + ". Check the review and confirm again.");
        return;
      case "conflict":
        // Retries stay within the records this review fixed.
        setFixedIds(fixedIds ?? review.ids);
        setConflicts(result.conflicts);
        setStage("resolve");
        setNotice("Nothing was changed. Fix or exclude these records, or update the rest without them.");
        return;
      case "failed":
        setNotice(result.message);
        return;
      case "invalid":
        setStage("edit");
        setIssues(result.issues);
        return;
      case "oversized":
        setStage("edit");
        setIssues([{ message: result.message }]);
        return;
      case "unavailable":
        setStage("edit");
        setIssues([{ message: result.reason }]);
        return;
    }
  };

  const conflictsById = new Map(conflicts.map((c) => [c.id, c]));
  const draftFields = draft.map((d) => fieldOf(d.field));
  const updateRemaining = () => {
    const next = new Set([...excludedIds, ...conflicts.map((c) => c.id)]);
    setExcludedIds(next);
    void runPreview(next);
  };
  const nothingToChange = review !== null && review.counts.change === 0;
  const confirmBlocked = !review || nothingToChange || (review.matchesAll && !wholeTableConfirmed);

  const overlay = (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-sm">
      <${Card} className="w-full max-w-4xl mx-4 max-h-[90vh] overflow-y-auto p-6 shadow-2xl bg-background space-y-5" role="dialog" aria-label={"Update " + model + " records"}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-primary/10 border border-primary/30 flex items-center justify-center">
              <${PencilLine} className="w-4 h-4 text-primary" />
            </div>
            <div>
              <p className="font-semibold text-sm">
                Update <span className="text-primary">{model}</span> {mode === "selected" ? "(" + selectedIds.length + " selected)" : "by filter"}
              </p>
              <p className="text-xs text-muted-foreground">
                {stage === "edit"
                  ? "Choose the fields to change. Fields you don't add stay as they are."
                  : stage === "done"
                    ? "The update is saved; the table shows the stored values."
                    : "Nothing is written until you confirm."}
              </p>
            </div>
          </div>
          <${Button} variant="ghost" size="icon-sm" aria-label="Close" disabled={commitMutation.isPending} onClick={onClose}>
            <${X} className="w-4 h-4" />
          </${Button}>
        </div>

        {stage === "edit" ? (
          <div className="space-y-4">
            {mode === "filter" && (
              <div className="space-y-2">
                <p className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Records matching</p>
                {filterSchema && filterModel ? (
                  <${FilterGroupEditor} schema={filterSchema} model={filterModel.name} group={filterDraft} depth={0} onChange={changeFilter} />
                ) : (
                  <p className="text-xs text-muted-foreground">Loading the filters…</p>
                )}
                <p className="text-[11px] text-muted-foreground">These conditions are this update's own; the table's filters don't change. The search box isn't part of them.</p>
              </div>
            )}

            {notice && <Problems messages={[notice]} />}
            <Problems messages={general} />

            <div className="space-y-2">
              <p className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Fields</p>
              {draft.length === 0 && <p className="text-xs text-muted-foreground">No fields yet.</p>}
              {draft.map((entry, index) => {
                const field = fieldOf(entry.field);
                const problems = byField[entry.field] ?? [];
                return (
                  <div key={entry.field} className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="w-40 truncate text-sm font-medium" title={field.name}>
                        {field.label}
                      </span>
                      <${Select} value={entry.action} onValueChange={(action) => updateDraft(index, { action: action as ${BulkDraftAction} })}>
                        <${SelectTrigger} className="h-8 w-36 text-xs" aria-label={field.label + " action"}>
                          <${SelectValue} />
                        </${SelectTrigger}>
                        <${SelectContent}>
                          {${bulkActionsFor}(field).map((option) => (
                            <${SelectItem} key={option.action} value={option.action}>
                              {option.label}
                            </${SelectItem}>
                          ))}
                        </${SelectContent}>
                      </${Select}>
                      {entry.action === "set" && <ValueInput field={field} text={entry.text} onChange={(text) => updateDraft(index, { text })} invalid={problems.length > 0} />}
                      {entry.action === "today" && <span className="text-xs text-muted-foreground">today in {${browserTimeZone}()}, resolved when you review</span>}
                      <${Button} variant="ghost" size="icon-sm" aria-label={"Remove " + field.label} onClick={() => removeField(index)}>
                        <${X} className="w-3.5 h-3.5" />
                      </${Button}>
                    </div>
                    {problems.map((message, i) => (
                      <p key={i} className="pl-40 ml-2 text-xs text-red-400">
                        {message}
                      </p>
                    ))}
                  </div>
                );
              })}
              {unused.length > 0 && (
                <${Select} value={NO_FIELD} onValueChange={(name) => name !== NO_FIELD && addField(name)}>
                  <${SelectTrigger} className="h-8 w-56 text-xs" aria-label="Add a field">
                    <span className="flex items-center gap-1.5">
                      <${Plus} className="w-3.5 h-3.5" /> Add a field
                    </span>
                  </${SelectTrigger}>
                  <${SelectContent}>
                    {unused.map((field) => (
                      <${SelectItem} key={field.name} value={field.name}>
                        {field.label}
                      </${SelectItem}>
                    ))}
                  </${SelectContent}>
                </${Select}>
              )}
              {config.excluded.length > 0 && (
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">Fields that can't be changed in bulk ({config.excluded.length})</summary>
                  <ul className="mt-1 space-y-0.5 pl-4">
                    {config.excluded.map((e) => (
                      <li key={e.name}>
                        {e.name}: {e.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <${Button} variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </${Button}>
              <${Button} onClick={() => runPreview()} disabled={pending || draft.length === 0}>
                {previewMutation.isPending && <${Loader2} className="w-3.5 h-3.5 animate-spin" />}
                Review update
              </${Button}>
            </div>
          </div>
        ) : stage === "done" ? (
          <div className="space-y-4">
            <OutcomeSummary rows={outcome} mode={mode} note={storedNote} />
            <div className="flex justify-end">
              <${Button} onClick={onClose}>Close</${Button}>
            </div>
          </div>
        ) : stage === "resolve" ? (
          <div className="space-y-4">
            {notice && <Problems messages={[notice]} />}
            <Problems messages={issues.map((issue) => issue.message)} />
            <div className="space-y-2">
              {conflicts.map((conflict) => (
                <ConflictRow
                  key={conflict.id}
                  conflict={conflict}
                  label={review?.rows.find((row) => row.id === conflict.id)?.label}
                  fields={draftFields}
                  excluded={excludedIds.has(conflict.id)}
                  onExclude={(excluded) => setExcluded(conflict.id, excluded)}
                  overrides={overrides[conflict.id] ?? {}}
                  onOverride={(field, override) => setOverride(conflict.id, field, override)}
                />
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Every retry is reviewed again before it is written, and stays within the records of the first review.
            </p>
            <div className="flex justify-end gap-2">
              <${Button} variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </${Button}>
              <${Button} variant="outline" onClick={() => setStage("edit")} disabled={pending}>
                Edit shared values
              </${Button}>
              <${Button} variant="outline" onClick={updateRemaining} disabled={pending}>
                Update remaining
              </${Button}>
              <${Button} onClick={() => runPreview()} disabled={pending}>
                {previewMutation.isPending && <${Loader2} className="w-3.5 h-3.5 animate-spin" />}
                Review again
              </${Button}>
            </div>
          </div>
        ) : (
          review && (
            <div className="space-y-4">
              {excludedIds.size > 0 && (
                <p className="text-xs text-muted-foreground">
                  {excludedIds.size === 1 ? "1 record you excluded is" : excludedIds.size + " records you excluded are"} left out.
                </p>
              )}
              {mode === "filter" && (
                <p className="text-xs font-mono text-muted-foreground">
                  Records matching: <span className="text-foreground">{${describeFilter}(${bulkTargetFilter}(filterDraft))}</span>
                </p>
              )}
              {notice && <Problems messages={[notice]} />}
              <ReviewSummary review={review} fields={fields} conflicts={conflictsById} />

              {nothingToChange && (
                <p className="text-sm text-muted-foreground">
                  {review.counts.target === 0
                    ? "No records are targeted, so there is nothing to update. Go back to change the target."
                    : "Every targeted record already holds these values, so there is nothing to update."}
                </p>
              )}
              {review.matchesAll && !nothingToChange && (
                <label className="flex items-center gap-2 text-sm">
                  <${Checkbox} checked={wholeTableConfirmed} onCheckedChange={(checked) => setWholeTableConfirmed(checked === true)} />
                  This filter matches every {model} record. Update all {review.counts.target} of them.
                </label>
              )}

              <div className="flex justify-end gap-2">
                <${Button} variant="outline" onClick={onClose} disabled={commitMutation.isPending}>
                  Cancel
                </${Button}>
                <${Button}
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setStage("edit");
                    setNotice(null);
                    setConflicts([]);
                  }}
                >
                  Back to edit
                </${Button}>
                <${Button} onClick={confirm} disabled={pending || confirmBlocked}>
                  {commitMutation.isPending && <${Loader2} className="w-3.5 h-3.5 animate-spin" />}
                  {review.counts.change === 1 ? "Update 1 record" : "Update " + review.counts.change + " records"}
                </${Button}>
              </div>
            </div>
          )
        )}
      </${Card}>
    </div>
  );

  if (!mounted) return null;
  return ${createPortal}(overlay, document.body);
}
`.toString({ prefix: '"use client";' });

export default writeBulkUpdatePanel;
