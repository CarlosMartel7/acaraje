import { code, imp } from "ts-poet";

const useState = imp("useState@react");
const useGraph = imp("useGraph@@/query/hooks/use-graph");
const GraphWorkspace = imp("GraphWorkspace@@/components/routes/graph/workspace");
const Button = imp("Button@@/components/ui/button");

export default function writeGraphContent() {
  return code`
const selectClass = "h-9 min-w-40 rounded-md border border-input bg-background px-3 text-sm text-foreground";

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="rounded-lg border border-destructive/40 bg-card p-4 text-sm">
    <p>{message}</p>
    <${Button} className="mt-3" type="button" variant="outline" size="sm" onClick={retry}>Try again</${Button}>
  </div>;
}

export default function GraphContent() {
  const [dial, setDial] = ${useState}(false);
  const [graphId, setGraphId] = ${useState}("");
  const [groupId, setGroupId] = ${useState}("");
  const [focusInAll, setFocusInAll] = ${useState}<string>();
  const catalog = ${useGraph}({ action: "list" });
  const graphs = catalog.data?.action === "list" ? catalog.data.graphs : [];
  const active = graphs.find((graph) => graph.id === graphId) ?? graphs[0];
  const dataset = ${useGraph}(!active ? null : dial ? { action: "overview", graph: active.id, group: groupId || undefined } : { action: "initial", graph: active.id, group: groupId || undefined });
  const page = dataset.data?.action === "initial" || dataset.data?.action === "overview" ? dataset.data.page : null;

  return <section className="mx-auto flex w-full max-w-screen-2xl min-w-0 flex-col gap-4 p-4 sm:p-6" aria-label="Record graph">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Graph</h1>
      {active && <div className="flex flex-wrap gap-3">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Graph
          <select className={selectClass} value={active.id} onChange={(event) => { setDial(false); setGraphId(event.target.value); setGroupId(""); setFocusInAll(undefined); }}>
            {graphs.map((graph) => <option key={graph.id} value={graph.id}>{graph.label}</option>)}
          </select>
        </label>
        {active.grouped && <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Group
          <select className={selectClass} value={groupId} onChange={(event) => { setGroupId(event.target.value); setFocusInAll(undefined); }}>
            <option value="">All</option>
            {groupId && !page?.groups.some((group) => group.id === groupId) && <option value={groupId}>Selected group</option>}
            {page?.groups.map((group) => <option key={group.id} value={group.id}>{group.label}</option>)}
          </select>
        </label>}
      </div>}
    </header>
    {catalog.isPending ? <p role="status">Loading graphs…</p>
      : catalog.isError ? <LoadError message={catalog.error.message} retry={() => void catalog.refetch()} />
      : !active ? <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
          No graphs configured. Add a graph to acaraje-design.json and run update-schema.
        </p>
      : dataset.isPending ? <p role="status">Loading records…</p>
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
