import { code, imp } from "ts-poet";

const useState = imp("useState@react")
const useEffect = imp("useEffect@react")
const useRef = imp("useRef@react")
const Copy = imp("Copy@lucide-react")
const Card = imp("Card@@/components/ui/card")
const Button = imp("Button@@/components/ui/button")
const Textarea = imp("Textarea@@/components/ui/textarea")
const useProposeView = imp("useProposeView@@/query/hooks/use-views")
const ViewReviewGate = imp("ViewReviewGate@@/lib/views/review-gate")
const useViewDefinition = imp("useViewDefinition@@/query/hooks/use-views")
const viewLabel = imp("viewLabel@@/lib/views/paths")

/**
 * The local SQL manager of Database Views: create, edit or drop a view in a panel started with next
 * dev. Nothing here changes the database or runs the draft SQL: "Review" checks the change against
 * the last verified catalog read and shows the installed and proposed SQL, the output columns, the
 * views that read it and the target; "Save for the CLI" writes the reviewed proposal and gives the
 * command that prepares its migration.
 */
export const writeViewEditor = () => code`
export type ViewChange =
  | { operation: "create" }
  | { operation: "edit"; view: Views.Summary }
  | { operation: "drop"; view: Views.Summary };

const TITLES = { create: "New view", edit: "Edit view definition", drop: "Drop view" } as const;

const EXAMPLE = "CREATE VIEW active_customers AS\\nSELECT id, email\\nFROM customers\\nWHERE active";

function SqlBlock({ label, sql }: { label: string; sql: string }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-[11px] leading-relaxed">{sql}</pre>
    </div>
  );
}

function Names({ names }: { names: string[] }) {
  return <span className="font-mono">{names.join(", ")}</span>;
}

/** What the change does to the output columns, as far as the SQL tells before it runs. */
function ColumnChanges({ columns }: { columns: Views.ProposalColumns }) {
  return (
    <div className="space-y-1 text-xs">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Output columns</p>
      {columns.installed && (
        <p>
          <span className="text-muted-foreground">Installed</span>{" "}
          <span className="font-mono">{columns.installed.map((column) => column.name + (column.type ? " " + column.type : "")).join(", ")}</span>
        </p>
      )}
      {columns.proposed && (
        <p>
          <span className="text-muted-foreground">Proposed</span> <Names names={columns.proposed} />
        </p>
      )}
      {columns.undetermined && <p className="text-muted-foreground">The proposed columns can't be read from the SQL: {columns.undetermined}.</p>}
      {columns.added.length > 0 && (
        <p>
          <span className="text-muted-foreground">Added</span> <Names names={columns.added} />
        </p>
      )}
      {columns.removed.length > 0 && (
        <p>
          <span className="text-muted-foreground">Removed or renamed</span> <Names names={columns.removed} />
        </p>
      )}
    </div>
  );
}

export function ViewProposalReview({ review }: { review: Views.ProposalReview }) {
  const { proposal, saved } = review;
  const [copied, setCopied] = ${useState}(false);
  return (
    <div className="space-y-3.5 border-t border-border pt-3.5">
      <div className="space-y-1 text-xs">
        <p>
          <span className="text-muted-foreground">Project</span> <span className="font-mono">{proposal.project}</span>
        </p>
        <p>
          <span className="text-muted-foreground">Database</span>{" "}
          <span className="font-mono">
            {proposal.target.dialect} · {proposal.target.database}
          </span>
        </p>
        <p>
          <span className="text-muted-foreground">View</span> <span className="font-mono">{${viewLabel}(proposal.view)}</span>
        </p>
      </div>

      {proposal.installed && (
        <SqlBlock label={"Installed (verified " + new Date(proposal.installed.verifiedAt).toLocaleString() + ")"} sql={proposal.installed.definition} />
      )}
      {proposal.proposed && <SqlBlock label="Proposed" sql={proposal.proposed.definition} />}
      <ColumnChanges columns={proposal.columns} />

      <p className="text-xs">
        {proposal.dependents.length === 0 ? (
          "No installed view reads this one."
        ) : (
          <>
            Read by <Names names={proposal.dependents.map((dependent) => ${viewLabel}(dependent))} />, which keep working after the change.
          </>
        )}
      </p>
      {proposal.notes.map((note) => (
        <p key={note} className="text-xs text-muted-foreground">
          {note}
        </p>
      ))}

      <SqlBlock label="Statements" sql={proposal.statements.map((statement) => statement + ";").join("\\n\\n")} />

      {saved && (
        <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
          <p>
            Saved to <span className="font-mono">{saved.file}</span>. Run this in the project to prepare the migration; applying it to
            the database is a separate confirmation:
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 overflow-x-auto rounded bg-background px-2 py-1.5 font-mono">{saved.command}</code>
            <${Button}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(saved.command).then(() => setCopied(true));
              }}
            >
              <${Copy} className="mr-1.5 h-3.5 w-3.5" />
              {copied ? "Copied" : "Copy"}
            </${Button}>
          </div>
        </div>
      )}
    </div>
  );
}

export function ViewEditor({ change, dialect, onClose }: { change: ViewChange; dialect: SchemaMetadata.Dialect; onClose: () => void }) {
  const installed = change.operation === "create" ? null : change.view;
  // An edit starts from the installed definition, which only a local panel sends.
  const definition = ${useViewDefinition}(change.operation === "edit" ? change.view.id : null);
  const [sql, setSql] = ${useState}(change.operation === "create" ? EXAMPLE : "");
  const [loaded, setLoaded] = ${useState}(false);
  const [review, setReview] = ${useState}<Views.ProposalReview | null>(null);
  const reviewGate = ${useRef}(new ${ViewReviewGate}());
  const propose = ${useProposeView}();

  ${useEffect}(() => {
    if (definition.data && !loaded) {
      setSql(definition.data.sql);
      setLoaded(true);
    }
  }, [definition.data, loaded]);

  const input = (): Views.ProposalInput => {
    if (change.operation === "drop") return { operation: "drop", id: change.view.id };
    return change.operation === "create" ? { operation: "create", sql } : { operation: "edit", id: change.view.id, sql };
  };
  const submit = (save: boolean) => {
    const version = reviewGate.current.currentVersion();
    const savedDraft = save ? reviewGate.current.saveRequest() : null;
    if (save && !savedDraft) return;
    const attempt = save ? null : reviewGate.current.begin(input());
    const requestInput = savedDraft?.input ?? attempt!.input;
    propose.mutate(
      { input: requestInput, save, ...(savedDraft ? { expectedId: savedDraft.expectedId } : {}) },
      { onSuccess: (result) => {
        if (save) {
          if (reviewGate.current.isCurrent(version) && result.proposal.id === savedDraft!.expectedId) setReview(result);
        } else if (reviewGate.current.accept(attempt!, result.proposal.id)) {
          setReview(result);
        }
      } },
    );
  };
  const waiting = change.operation === "edit" && !loaded;

  return (
    <${Card} className="space-y-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          {TITLES[change.operation]}
          {installed ? " · " + ${viewLabel}(installed) : ""}
        </h2>
        <${Button} type="button" variant="ghost" size="sm" onClick={onClose}>
          Close
        </${Button}>
      </div>

      {change.operation === "drop" ? (
        <p className="text-xs text-muted-foreground">
          Review the drop: it is refused while another view reads this one, since nothing cascades. The view's panel page goes away once
          the CLI applies the change and synchronizes the views.
        </p>
      ) : definition.error ? (
        <p className="whitespace-pre-wrap text-xs text-destructive">{definition.error.message}</p>
      ) : waiting ? (
        <p className="text-xs text-muted-foreground">Loading the installed definition…</p>
      ) : (
        <label className="block space-y-1.5 text-xs">
          <span className="font-semibold">One CREATE VIEW statement ({dialect})</span>
          <${Textarea}
            value={sql}
            onChange={(e) => {
              reviewGate.current.invalidate();
              setSql(e.target.value);
              // Any edit after a review needs a fresh review before it can be saved.
              setReview(null);
            }}
            rows={10}
            spellCheck={false}
            className="font-mono text-[11px]"
          />
          <span className="block text-muted-foreground">
            The SQL isn't run here. Name every output column (a column list or aliases) so the review can compare them.
          </span>
        </label>
      )}

      {propose.error && <p className="whitespace-pre-wrap text-xs text-destructive">{propose.error.message}</p>}

      <div className="flex gap-2">
        <${Button} type="button" size="sm" variant="outline" disabled={propose.isPending || waiting} onClick={() => submit(false)}>
          Review
        </${Button}>
        <${Button} type="button" size="sm" disabled={propose.isPending || !review || review.saved !== null} onClick={() => submit(true)}>
          Save for the CLI
        </${Button}>
      </div>

      {review && <ViewProposalReview review={review} />}
    </${Card}>
  );
}
`.toString({ prefix: '"use client";' });

export default writeViewEditor;
