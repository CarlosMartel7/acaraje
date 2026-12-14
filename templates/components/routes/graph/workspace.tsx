import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react");
const useMemo = imp("useMemo@react");
const useRef = imp("useRef@react");
const Ref = imp("t:Ref@react");
const useState = imp("useState@react");
const useGraph = imp("useGraph@@/query/hooks/use-graph");
const GraphDial = imp("GraphDial@@/components/routes/graph/dial");
const GraphCanvas = imp("GraphCanvas@@/components/routes/graph/canvas");
const GraphDetails = imp("GraphDetails@@/components/routes/graph/details");
const GraphPage = imp("t:GraphPage@@/lib/graph/contract");
const GraphOption = imp("t:GraphOption@@/lib/graph/contract");
const mergeGraph = imp("mergeGraph@@/lib/graph/explore");
const keepDialSelection = imp("keepDialSelection@@/lib/graph/explore");
const highlightGraph = imp("highlightGraph@@/lib/graph/explore");
const Button = imp("Button@@/components/ui/button");

export default function writeGraphWorkspace() {
  return code`
type Selection = { id: string; expand: boolean; center: number; focus: number };

function Search({ graph, group, inputRef, onSelect }: {
  graph: string; group?: string; inputRef: ${Ref}<HTMLInputElement>; onSelect: (id: string) => void;
}) {
  const [text, setText] = ${useState}("");
  const [query, setQuery] = ${useState}("");
  const search = ${useGraph}(query ? { action: "search", graph, group, query } : null);
  const result = search.data?.action === "search" ? search.data.search : null;
  return <div className="space-y-2">
    <form className="flex max-w-lg items-end gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(text.trim()); }}>
      <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium text-muted-foreground">
        Find a record
        <input ref={inputRef} type="search" className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
          value={text} placeholder="Search by title or record ID" maxLength={128}
          onChange={(event) => { setText(event.target.value); setQuery(""); }} />
      </label>
      <${Button} type="submit" size="sm" disabled={!text.trim()}>Search</${Button}>
    </form>
    {query && (search.isPending ? <p role="status" className="text-sm text-muted-foreground">Searching…</p>
      : search.isError ? <div role="alert" className="flex items-center gap-2 text-sm">
          <p>{search.error.message}</p>
          <${Button} type="button" size="sm" variant="outline" onClick={() => void search.refetch()}>Try again</${Button}>
        </div>
      : result && (result.results.length === 0 ? <p role="status" className="text-sm text-muted-foreground">No matching records.</p> : (
        <div className="max-w-lg rounded-md border border-border bg-card p-2">
          <p role="status" className="px-2 text-xs text-muted-foreground">
            {result.results.length} results shown{result.partial ? " · Refine your search for more matches" : ""}
          </p>
          <ul aria-label="Search results" className="mt-1 max-h-52 overflow-auto">
            {result.results.map((item) => <li key={item.id}>
              <button type="button" className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-primary"
                onClick={() => { setQuery(""); onSelect(item.id); }}>{item.label} <span className="text-xs text-muted-foreground">#{item.id}</span></button>
            </li>)}
          </ul>
        </div>)))}
  </div>;
}

export function GraphWorkspace({ dial, switchMode, initial, graph, group, startAt, onSwitchToAll }: {
  dial: boolean; switchMode: (id?: string) => void;
  initial: ${GraphPage}; graph: ${GraphOption}; group?: string; startAt?: string; onSwitchToAll: (id: string) => void;
}) {
  const [sector, setSector] = ${useState}<string>();
  const focused = ${useGraph}(dial && initial.partial && sector !== undefined
    ? { action: "overview", graph: graph.id, group, sector } : null);
  const sample = focused.data?.action === "overview" ? focused.data.page : initial;
  const [tree, setLoaded] = ${useState}({ nodes: initial.nodes, edges: initial.edges, partial: initial.partial });
  const [selection, setSelection] = ${useState}<Selection | null>(() => startAt ? { id: startAt, expand: true, center: 1, focus: 1 } : null);
  const serial = ${useRef}(startAt ? 1 : 0);
  const searchInput = ${useRef}<HTMLInputElement>(null);
  const returnFocus = ${useRef}<HTMLElement | null>(null);
  const detail = ${useGraph}(selection ? { action: "expand", graph: graph.id, group, id: selection.id } : null);
  const neighborhood = detail.data?.action === "expand" ? detail.data.page : null;

  ${useEffect}(() => {
    if (!dial && selection?.expand && neighborhood) {
      setLoaded((current) => ${mergeGraph}(current, neighborhood, selection.id, graph.limits));
    }
  }, [dial, graph.limits, neighborhood, selection]);

  const loaded = ${useMemo}(() => {
    if (!dial) return tree;
    if (!selection || !neighborhood) return sample;
    return selection.expand
      ? ${mergeGraph}(neighborhood, sample, selection.id, graph.limits)
      : ${keepDialSelection}(sample, neighborhood, selection.id, graph.limits);
  }, [dial, tree, sample, selection, neighborhood, graph.limits]);

  const selected = selection?.id ?? null;
  const record = neighborhood?.nodes[0] ?? loaded.nodes.find((node) => node.id === selected);
  const paths = ${useMemo}(() => selected === null ? null : ${highlightGraph}(loaded.edges, selected, graph.limits.depth),
    [graph.limits.depth, loaded.edges, selected]);
  const inspect = (id: string, center: boolean) => {
    if (!center && selected === id) return;
    if (selected === null && document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement;
    serial.current += 1;
    setSelection({ id, expand: center, center: center ? serial.current : 0, focus: serial.current });
  };
  const showSector = (next?: string) => {
    setSector(next);
    setSelection((current) => current?.expand ? { ...current, expand: false } : current);
  };
  const close = () => {
    setSelection(null);
    const previous = returnFocus.current;
    const target = previous?.isConnected && previous !== document.body ? previous : searchInput.current;
    target?.focus({ preventScroll: true });
  };

  return <>
    {graph.sectors && <div role="group" aria-label="Graph view" className="flex gap-2">
      {["Tree", "Dial"].map(mode => {
        const current = dial === (mode === "Dial");
        return <${Button} key={mode} size="sm" aria-pressed={current} variant={current ? "default" : "outline"}
          onClick={() => { if (!current) switchMode(selected ?? undefined); }}>{mode}</${Button}>;
      })}
    </div>}
    {focused.isFetching && <p role="status">Loading sector…</p>}
    {focused.isError && <p role="alert">Could not load sector. <button onClick={() => void focused.refetch()}>Try again</button></p>}
    <Search graph={graph.id} group={group} inputRef={searchInput} onSelect={(id) => inspect(id, true)} />
    <p role="status" className="text-sm text-muted-foreground">
      {loaded.nodes.length} records loaded · {loaded.edges.length} links loaded{loaded.partial ? " · Partial results" : ""}
    </p>
    {selected !== null && <p className="flex flex-wrap gap-4 text-xs text-muted-foreground">
      <span className="flex items-center gap-2"><span aria-hidden="true" className="w-6 border-t-2 border-dashed border-violet-500" />Incoming paths</span>
      <span className="flex items-center gap-2"><span aria-hidden="true" className="w-6 border-t-2 border-teal-600" />Outgoing paths</span>
    </p>}
    <div className={"grid items-start gap-4 " + (record ? "lg:grid-cols-[minmax(0,1fr)_320px]" : "grid-cols-1")}>
      {loaded.nodes.length > 0
        ? dial && graph.sectors
          ? <${GraphDial} nodes={loaded.nodes} edges={loaded.edges} sectors={graph.sectors}
              selected={selected} paths={paths} sector={sector} onSector={showSector}
              onTree={() => switchMode(selected ?? undefined)} onSelect={(id) => inspect(id, false)} />
          : <${GraphCanvas} nodes={loaded.nodes} edges={loaded.edges} groupedColumns={!!graph.columnField}
            selected={selected} center={selection?.center ?? 0} paths={paths}
            onSelect={(id) => inspect(id, false)} />
        : <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">No records match this graph and group.</p>}
      {selected !== null && (record
        ? <${GraphDetails} model={graph.model} record={record} links={neighborhood?.links ?? []}
            onClose={close} onExpand={() => setSelection((current) => current && { ...current, expand: true })}
            onFollow={(link) => link.outsideGroup ? onSwitchToAll(link.id) : inspect(link.id, true)}
            onRetry={() => void detail.refetch()} pending={detail.isPending} error={detail.error?.message}
            focus={selection?.focus ?? 0} partial={loaded.partial || !!paths?.partial || !!neighborhood?.partial} />
        : <p role={detail.isError ? "alert" : "status"} className="text-sm text-muted-foreground">
            {detail.isError ? <>{detail.error.message} <button onClick={() => void detail.refetch()}>Try again</button> <button onClick={close}>Close</button></> : "Loading selected record…"}
          </p>)}
    </div>
  </>;
}
`.toString({ prefix: '"use client";' });
}
