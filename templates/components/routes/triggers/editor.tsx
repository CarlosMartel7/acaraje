import { code, imp } from "ts-poet";

const useState = imp("useState@react")
const Copy = imp("Copy@lucide-react")
const Card = imp("Card@@/components/ui/card")
const Button = imp("Button@@/components/ui/button")
const useProposeTrigger = imp("useProposeTrigger@@/query/hooks/use-triggers")

// Create, edit or remove a general trigger in a local development panel. Nothing here changes the
// database: "Review" shows the installed and proposed SQL, the target and the dependencies, and
// "Save for the CLI" writes the reviewed proposal and gives the command that prepares it. The
// review panel is shared with the Audit Triggers page's capture editor (./audit-editor).
export const writeTriggerEditor = () => code`
export type TriggerChange =
  | { operation: "create" }
  | { operation: "edit"; trigger: Triggers.InstalledTrigger }
  | { operation: "remove"; trigger: Triggers.InstalledTrigger };

const TITLES = { create: "New trigger", edit: "Edit trigger", remove: "Remove trigger" } as const;

const ACTIONS: Record<Triggers.ProposalDependency["action"], string> = {
  "create-or-replace": "created or replaced",
  drop: "dropped",
  keep: "kept",
};

function SqlBlock({ label, sql }: { label: string; sql: string | null }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      {sql === null ? (
        <p className="text-xs text-muted-foreground">None.</p>
      ) : (
        <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-[11px] leading-relaxed">{sql}</pre>
      )}
    </div>
  );
}

/** The definitions an audit proposal was reviewed against: each trigger's, and each distinct function's once. */
function installedAuditSql(proposal: Triggers.AuditProposal): { label: string; sql: string | null }[] {
  const blocks: { label: string; sql: string | null }[] = [];
  const functions = new Set<string>();
  for (const trigger of proposal.installed.triggers) {
    blocks.push({ label: "Installed " + trigger.name, sql: trigger.definition });
    if (trigger.functionDefinition !== null && !functions.has(trigger.functionDefinition)) {
      functions.add(trigger.functionDefinition);
      blocks.push({ label: "Installed function of " + trigger.name, sql: trigger.functionDefinition });
    }
  }
  return blocks;
}

export function ProposalReviewPanel({ review }: { review: Triggers.ProposalReview }) {
  const { proposal, saved } = review;
  const [copied, setCopied] = ${useState}(false);
  const verified = "verified " + new Date(proposal.installed?.inspectedAt ?? "").toLocaleString();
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
        {proposal.kind === "general" ? (
          <p>
            <span className="text-muted-foreground">Trigger</span>{" "}
            <span className="font-mono">
              {proposal.trigger.name} on {proposal.trigger.schema ? proposal.trigger.schema + "." : ""}
              {proposal.trigger.table}
            </span>
          </p>
        ) : (
          <p>
            <span className="text-muted-foreground">Audit capture of</span>{" "}
            <span className="font-mono">
              {proposal.table.schema ? proposal.table.schema + "." : ""}
              {proposal.table.name}
            </span>
          </p>
        )}
      </div>

      {proposal.kind === "general" ? (
        <>
          {proposal.operation !== "create" && <SqlBlock label={"Installed (" + verified + ")"} sql={proposal.installed!.definition} />}
          {proposal.proposed && <SqlBlock label="Proposed" sql={proposal.proposed.definition} />}
          {proposal.proposed?.functionDefinition && <SqlBlock label="Proposed function" sql={proposal.proposed.functionDefinition} />}
        </>
      ) : (
        <>
          <ul className="list-disc space-y-1 pl-4 text-xs">
            {proposal.effect.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {installedAuditSql(proposal).map((block) => (
            <SqlBlock key={block.label} label={block.label + " (" + verified + ")"} sql={block.sql} />
          ))}
        </>
      )}

      {proposal.dependencies.length > 0 && (
        <ul className="space-y-1 text-xs">
          {proposal.dependencies.map((dependency) => (
            <li key={dependency.action + dependency.name}>
              Function <span className="font-mono">{dependency.name}</span> is {ACTIONS[dependency.action]}
              {dependency.usedBy.length > 0 ? "; also used by " + dependency.usedBy.join(", ") : ""}.
            </li>
          ))}
        </ul>
      )}
      {proposal.notes.map((note) => (
        <p key={note} className="text-xs text-muted-foreground">
          {note}
        </p>
      ))}

      <SqlBlock label="Statements" sql={proposal.statements.map((statement) => statement + ";").join("\\n\\n")} />

      {saved && (
        <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
          <p>
            Saved to <span className="font-mono">{saved.file}</span>. Run this in the project to prepare migration files; applying
            them to the database is a separate confirmation:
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

export function TriggerEditor({ change, dialect, onClose }: { change: TriggerChange; dialect: Triggers.Dialect; onClose: () => void }) {
  const installed = change.operation === "create" ? null : change.trigger;
  const [sql, setSql] = ${useState}(installed?.definition ?? "");
  const [functionSql, setFunctionSql] = ${useState}(installed?.function?.definition ?? "");
  const [dropFunction, setDropFunction] = ${useState}(false);
  const [review, setReview] = ${useState}<Triggers.ProposalReview | null>(null);
  const propose = ${useProposeTrigger}();

  const input = (): Triggers.ProposalInput => {
    if (change.operation === "remove") return { operation: "remove", id: change.trigger.id, dropFunction };
    const fn = dialect === "postgresql" && functionSql.trim() ? functionSql : undefined;
    return change.operation === "create"
      ? { operation: "create", sql, functionSql: fn }
      : { operation: "edit", id: change.trigger.id, sql, functionSql: fn };
  };
  const submit = (save: boolean) => propose.mutate({ input: input(), save }, { onSuccess: (result) => setReview(result) });
  // Any edit after a review needs a fresh review before it can be saved.
  const edited = (apply: () => void) => {
    apply();
    setReview(null);
  };

  return (
    <${Card} className="space-y-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          {TITLES[change.operation]}
          {installed ? " · " + installed.name : ""}
        </h2>
        <${Button} type="button" variant="ghost" size="sm" onClick={onClose}>
          Close
        </${Button}>
      </div>

      {change.operation === "remove" ? (
        installed?.function && (
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={dropFunction} onChange={(e) => edited(() => setDropFunction(e.target.checked))} />
            Also drop its function <span className="font-mono">{installed.function.name}</span> (only if no other trigger uses it)
          </label>
        )
      ) : (
        <>
          <label className="block space-y-1.5 text-xs">
            <span className="font-semibold">CREATE TRIGGER statement ({dialect})</span>
            <textarea
              value={sql}
              onChange={(e) => edited(() => setSql(e.target.value))}
              rows={8}
              spellCheck={false}
              className="w-full rounded-lg border border-border bg-background p-2.5 font-mono text-[11px]"
            />
          </label>
          {dialect === "postgresql" && (
            <label className="block space-y-1.5 text-xs">
              <span className="font-semibold">Trigger function (optional: CREATE OR REPLACE FUNCTION ... RETURNS trigger)</span>
              <textarea
                value={functionSql}
                onChange={(e) => edited(() => setFunctionSql(e.target.value))}
                rows={8}
                spellCheck={false}
                className="w-full rounded-lg border border-border bg-background p-2.5 font-mono text-[11px]"
              />
            </label>
          )}
        </>
      )}

      {propose.error && <p className="whitespace-pre-wrap text-xs text-destructive">{propose.error.message}</p>}

      <div className="flex gap-2">
        <${Button} type="button" size="sm" variant="outline" disabled={propose.isPending} onClick={() => submit(false)}>
          Review
        </${Button}>
        <${Button} type="button" size="sm" disabled={propose.isPending || !review || review.saved !== null} onClick={() => submit(true)}>
          Save for the CLI
        </${Button}>
      </div>

      {review && <ProposalReviewPanel review={review} />}
    </${Card}>
  );
}
`.toString({ prefix: '"use client";' });

export default writeTriggerEditor;
