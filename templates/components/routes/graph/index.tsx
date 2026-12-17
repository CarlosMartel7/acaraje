import { code, imp } from "ts-poet";

const useState = imp("useState@react");
const useGraph = imp("useGraph@@/query/hooks/use-graph");
const GraphWorkspace = imp("GraphWorkspace@@/components/routes/graph/workspace");
const Button = imp("Button@@/components/ui/button");

export default function writeGraphContent() {
  return code`
import type { GraphResult } from "@/lib/graph/contract";
import { GraphSkeleton } from "./skeleton";
import { GraphTags } from "./tags";

const selectClass = "h-9 min-w-40 rounded-md border border-input bg-background px-3 text-sm text-foreground";

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="rounded-lg border border-destructive/40 bg-card p-4 text-sm">
    <p>{message}</p>
    <${Button} className="mt-3" type="button" variant="outline" size="sm" onClick={retry}>Try again</${Button}>
  </div>;
}

export default function GraphContent({catalogData, initialData}: {catalogData?: GraphResult; initialData?: GraphResult}) {
  const [dial, setDial] = ${useState}(false);
  const [graphId, setGraphId] = ${useState}("");
  const [groupId, setGroupId] = ${useState}("");
  const [focusInAll, setFocusInAll] = ${useState}<string>();
  const catalog = ${useGraph}({ action: "list" }, catalogData);
  const graphs = catalog.data?.action === "list" ? catalog.data.graphs : [];
  const active = graphs.find((graph) => graph.id === graphId) ?? graphs[0];
  const dataset = ${useGraph}(!active ? null : dial ? { action: "overview", graph: active.id, group: groupId || undefined } : { action: "initial", graph: active.id, group: groupId || undefined },
    !dial && !groupId && catalogData?.action === "list" && active?.id === catalogData.graphs[0]?.id ? initialData : undefined);
  const page = dataset.data?.action === "initial" || dataset.data?.action === "overview" ? dataset.data.page : null;

  return <section className="flex w-full min-w-0 flex-col gap-4 p-3 sm:p-4" aria-label="Record graph">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">{active?.label ?? "Graph"}</h1>
      {active && <div className="flex flex-wrap gap-3">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Graph
          <select className={selectClass} value={active.id} onChange={(event) => { setDial(false); setGraphId(event.target.value); setGroupId(""); setFocusInAll(undefined); }}>
            {graphs.map((graph) => <option key={graph.id} value={graph.id}>{graph.label}</option>)}
          </select>
        </label>
        {active.grouped && !page && <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Group
          <select className={selectClass} value={groupId} onChange={(event) => { setGroupId(event.target.value); setFocusInAll(undefined); }}>
            <option value="">All</option>
            {groupId && <option value={groupId}>Selected group</option>}
          </select>
        </label>}
      </div>}
    </header>
    {active?.grouped && page && <GraphTags key={active.id} label="Filter by group">
      {[{id:"", label:"All records"}, ...page.groups].map(item =>
        <button type="button" key={item.id} aria-pressed={item.id === groupId}
          className="shrink-0 rounded-full border bg-card px-4 py-2 text-sm font-medium text-card-foreground aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
          onClick={() => {setGroupId(item.id); setFocusInAll(undefined);}}>{item.label}</button>)}
    </GraphTags>}
    {catalog.isPending ? <GraphSkeleton header={false} />
      : catalog.isError ? <LoadError message={catalog.error.message} retry={() => void catalog.refetch()} />
      : !active ? <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
          No graphs configured. Add a graph to acaraje-design.json and run update-schema.
        </p>
      : dataset.isPending ? <GraphSkeleton header={false} />
      : dataset.isError ? <><LoadError message={dataset.error.message} retry={() => void dataset.refetch()} />
          {dial && <button onClick={() => setDial(false)}>Open in Tree</button>}</>
      : page && <${GraphWorkspace}
          key={JSON.stringify([active.id, groupId, dial])}
          dial={dial} switchMode={(id) => { setFocusInAll(id); setDial(!dial); }}
          initial={page} graph={active} group={groupId || undefined} startAt={focusInAll}
          onSwitchToAll={(id) => { setFocusInAll(id); setGroupId(""); }} />
    }
  </section>;
}
`.toString({ prefix: '"use client";' });
}
