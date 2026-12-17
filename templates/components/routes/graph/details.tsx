import { code, imp } from "ts-poet";

const Link = imp("Link=next/link");
const useEffect = imp("useEffect@react");
const useRef = imp("useRef@react");
const Button = imp("Button@@/components/ui/button");
const acarajePath = imp("acarajePath@@/lib/acaraje-routes");
const GraphNode = imp("t:GraphNode@@/lib/graph/contract");
const GraphLink = imp("t:GraphLink@@/lib/graph/contract");
const ArrowUpRight = imp("ArrowUpRight@lucide-react");
const X = imp("X@lucide-react");

export default function writeGraphDetails() {
  return code`
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { DynamicForm } from "@/components/routes/crud/dynamic-form";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useOfferUndo } from "@/components/routes/crud/[model]/undo-toast";
import { notify } from "@/lib/notify";
import { useRefreshGraph } from "@/query/hooks/use-graph";
import { useCrudRecord, useCrudUpdate, useCrudDeleteWithUndo } from "@/query/hooks/use-crud";
import { useSchemas } from "@/query/hooks/use-schemas";
import { fieldIssuesOf } from "@/lib/crud/field-values";

function RecordEditor({model, record, onSaved, onClose}: Pick<Props, "model" | "record" | "onSaved" | "onClose">) {
  const schema = useSchemas();
  const query = useCrudRecord(model, record.id);
  const update = useCrudUpdate(model, record.id);
  const definition = schema.data?.models.find(item => item.name.toLowerCase() === model.toLowerCase());
  if (schema.isError || query.isError) return <p role="alert">{schema.error?.message ?? query.error?.message}</p>;
  if (schema.isPending || query.isPending) return <p role="status">Loading record…</p>;
  if (!definition || !query.data) return <p role="alert">Record unavailable.</p>;
  return <div className="mt-4 space-y-2 [&_form_.grid]:grid-cols-1 [&_form_button]:max-w-full">
    <DynamicForm modelName={definition.name} fields={definition.fields} enums={schema.data?.enums ?? []}
      initialData={query.data} isLoading={update.isPending} fieldIssues={fieldIssuesOf(update.error)}
      onCancel={onClose} onSubmit={async data => {
        try { await update.mutateAsync(data); } catch { return; }
        onSaved();
      }} />
    {update.isError && <p role="alert" className="text-sm text-destructive">{update.error.message}</p>}
    {update.isSuccess && <p role="status" className="text-sm text-muted-foreground">Changes saved</p>}
  </div>;
}

type Props = {
  onSaved: () => void; onDeleted: () => void;
  model: string; record: ${GraphNode}; links: ${GraphLink}[]; pending: boolean; error?: string;
  focus: number; partial: boolean; onClose: () => void; onExpand: () => void;
  onFollow: (link: ${GraphLink}) => void; onRetry: () => void;
};

export function GraphDetails({ model, record, links, pending, error, focus, partial, onSaved, onDeleted, onClose, onExpand, onFollow, onRetry }: Props) {
  const [confirming, setConfirming] = useState(false);
  const remove = useCrudDeleteWithUndo(model);
  const offerUndo = useOfferUndo(model);
  const refresh = useRefreshGraph();
  const deleteRecord = async () => {
    if (remove.isPending) return;
    try {
      await notify.track(remove.mutateAsync(record.id), {
        loading: "Deleting record…",
        success: ({undo}) => ({ title: "Record deleted", action: offerUndo(undo, () => void refresh()) }),
        error: {title: "Could not delete the record", description: "Check whether other records depend on it."},
      });
    } catch {
      setConfirming(false);
      return;
    }
    onDeleted();
  };
  const heading = ${useRef}<HTMLHeadingElement>(null);
  ${useEffect}(() => {
    if (focus > 0) heading.current?.focus({ preventScroll: true });
  }, [focus]);
  const href = ${acarajePath}("/crud/" + encodeURIComponent(model) + "/" + encodeURIComponent(record.id));

  return <aside aria-label="Record details" className="max-h-[max(22rem,calc(80dvh-6rem))] min-w-0 overflow-auto overscroll-contain rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-lg">
    <div className="flex items-start justify-between gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/15 text-lg font-bold text-primary">#</span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-muted-foreground">{model}</p>
        <h2 ref={heading} tabIndex={-1} className="break-words text-lg font-semibold focus-visible:outline-primary">{record.title}</h2>
      </div>
      <${Button} type="button" variant="ghost" size="icon" aria-label="Close record details" onClick={onClose}>
        <${X} className="size-4" aria-hidden="true" />
      </${Button}>
    </div>
    <Tabs defaultValue="edit" className="mt-4">
      <TabsList aria-label="Record views" className="grid w-full grid-cols-2">
        <TabsTrigger value="edit">Edit</TabsTrigger>
        <TabsTrigger value="links">Links</TabsTrigger>
      </TabsList>
      <TabsContent value="edit" forceMount className="data-[state=inactive]:hidden">
        <RecordEditor model={model} record={record} onSaved={onSaved} onClose={onClose} />
        <div className="mt-4 border-t pt-4">
          <${Button} type="button" size="sm" variant="outline" className="border-destructive/50 text-destructive"
            onClick={() => setConfirming(true)} disabled={remove.isPending}>
            <Trash2 className="size-4" /> Delete record
          </${Button}>
          <ConfirmDialog open={confirming} title="Delete record?" tone="destructive" confirmLabel="Delete record"
            description={<span className="break-words">This deletes {record.title} ({model} #{record.id}) from the database and removes it from every graph.</span>}
            busy={remove.isPending} onConfirm={deleteRecord} onCancel={() => setConfirming(false)} />
        </div>
      </TabsContent>
      <TabsContent value="links">
    {record.fields.length > 0 && <dl className="my-4 space-y-2 text-sm">
      {record.fields.map((field) => <div key={field.name} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
        <dt className="break-words text-muted-foreground">{field.name}</dt>
        <dd className="break-words">{field.value ?? "—"}</dd>
      </div>)}
    </dl>}
    <div className="my-4 flex flex-wrap gap-2">
      <${Button} size="sm" variant="outline" asChild>
        <${Link} href={href}>Open record <${ArrowUpRight} className="size-3" aria-hidden="true" /></${Link}>
      </${Button}>
      <${Button} type="button" size="sm" variant="outline" onClick={onExpand} disabled={pending}>Expand node</${Button}>
    </div>
    {pending && <p role="status" className="text-sm text-muted-foreground">Loading related records…</p>}
    {error && <div role="alert" className="space-y-2 text-sm">
      <p>{error}</p><${Button} type="button" variant="outline" size="sm" onClick={onRetry}>Try again</${Button}>
    </div>}
    {partial && <p className="my-2 text-xs text-muted-foreground">Paths are partial. Expand a related record to explore further.</p>}
    {!pending && !error && (["incoming", "outgoing"] as const).map((direction) => {
      const direct = links.filter((link) => link.direction === direction);
      return <section key={direction} className="mt-4 border-t border-border pt-3">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <span aria-hidden className={"w-5 border-t-2 " + (direction === "incoming" ? "border-foreground" : "border-dashed border-[#ff6227]")} />
          {direction === "incoming" ? "Incoming links" : "Outgoing links"} · {direct.length}
        </h3>
        {direct.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">None returned</p> : (
          <ul className="mt-3 space-y-2">
            {direct.map((link) => <li key={JSON.stringify([link.id, link.relation])}>
              <button type="button" className="block w-full rounded-xl border bg-muted/40 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-primary"
                onClick={() => onFollow(link)}>
                <span className="block break-words font-medium">{link.title}</span>
                <span className="block text-xs text-muted-foreground">
                  {link.label}{link.outsideGroup ? " · Outside this group. Switch to All." : ""}
                </span>
              </button>
            </li>)}
          </ul>
        )}
      </section>;
    })}
      </TabsContent>
    </Tabs>
  </aside>;
}
`.toString({ prefix: '"use client";' });
}
