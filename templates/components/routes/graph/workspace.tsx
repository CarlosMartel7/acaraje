import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react");
const useMemo = imp("useMemo@react");
const useRef = imp("useRef@react");
const Ref = imp("t:Ref@react");
const useState = imp("useState@react");
const useGraph = imp("useGraph@@/query/hooks/use-graph");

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
import { useCallback } from "react";
import { useConnectGraph, useRefreshGraph } from "@/query/hooks/use-graph";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link2, MousePointer2 } from "lucide-react";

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
  const connect = useConnectGraph();
  const [revision, setRevision] = ${useState}(0);
  const refresh = useRefreshGraph();
  const [draft, setDraft] = ${useState}<{source:string; target:string; relation:number} | null>(null);
  const [linkMode, setLinkMode] = ${useState}(false);
  const [source, setSource] = ${useState}<string>();
  const [sector, setSector] = ${useState}<string>();
  const focused = ${useGraph}(dial && initial.partial && sector !== undefined
    ? { action: "overview", graph: graph.id, group, sector } : null);
  const sample = focused.data?.action === "overview" ? focused.data.page : initial;
  const [tree, setLoaded] = ${useState}({ nodes: initial.nodes, edges: initial.edges, partial: initial.partial });
  ${useEffect}(() => { if (!dial) setLoaded(initial); }, [dial, initial]);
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
  }, [dial, graph.limits, neighborhood, selection, initial]);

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
  const close = useCallback(() => {
    setSelection(null);
    const previous = returnFocus.current;
    const target = previous?.isConnected && previous !== document.body ? previous : searchInput.current;
    target?.focus({ preventScroll: true });
  }, []);

  ${useEffect}(() => {
    if (!dial || selected === null) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat) return;
      if (document.querySelector('[role="alertdialog"], [role="dialog"], [role="listbox"], dialog[open]')) return;
      close();
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [dial, selected, close]);

  const saved = () => {
    setSelection(current => current && { ...current, expand: true });
    void refresh();
  };
  const startLink = (from:string, to:string) => {
    if (from === to) return;
    connect.reset();
    setDraft({ source:from, target:to, relation:0 });
    setLinkMode(false);
    setSource(undefined);
  };
  const title = (id:string) => loaded.nodes.find(node => node.id === id)?.title ?? id;
  const duplicate = draft && loaded.edges.some(edge => edge.source === draft.source && edge.target === draft.target && edge.relation === draft.relation);
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      {!dial && <div className="flex items-center gap-1 rounded-xl border bg-card p-1">
        <${Button} size="sm" variant={!linkMode ? "default" : "ghost"} aria-pressed={!linkMode}
          onClick={() => {setLinkMode(false); setSource(undefined);}}><MousePointer2 size={15}/>Select</${Button}>
        <${Button} size="sm" variant={linkMode ? "default" : "ghost"} aria-pressed={linkMode}
          onClick={() => {setLinkMode(true); setSource(undefined);}}><Link2 size={15}/>Link</${Button}>
      </div>}
      {graph.sectors && <div role="group" aria-label="Graph view" className="flex rounded-xl border bg-card p-1">
        {["Tree", "Dial"].map(mode => {
          const current = dial === (mode === "Dial");
          return <button type="button" key={mode} aria-pressed={current}
            className="rounded-lg px-4 py-1.5 text-sm font-medium text-muted-foreground aria-pressed:bg-foreground aria-pressed:text-background"
            onClick={() => { if (!current) switchMode(selected ?? undefined); }}>{mode}</button>;
        })}
      </div>}
      <Search graph={graph.id} group={group} inputRef={searchInput} onSelect={(id) => inspect(id, true)} />
    </div>
    {focused.isFetching && <p role="status">Loading sector…</p>}
    {focused.isError && <p role="alert">Could not load sector. <button onClick={() => void focused.refetch()}>Try again</button></p>}
    <p role="status" className="text-xs text-muted-foreground">
      {loaded.nodes.length} records loaded · {loaded.edges.length} links loaded{loaded.partial ? " · Partial results" : ""}
      {!dial && <>{" · "}{linkMode ? (source ? "Choose a target for " + title(source) : "Choose a source record") : "Drag a node to move it or pull its right dot onto another node to link."}</>}
    </p>
    {draft && <ConfirmDialog open tone="default" title="Add link" confirmLabel="Save link"
      busy={connect.isPending} onCancel={() => setDraft(null)}
      description={<div className="space-y-3">
        <p className="break-words">{title(draft.source)} → {title(draft.target)}</p>
        <label className="grid gap-2 text-sm">Relationship
          <select className="rounded-lg border bg-card p-2 text-card-foreground" value={draft.relation} disabled={connect.isPending}
            onChange={event => { connect.reset(); setDraft({...draft, relation:Number(event.target.value)}); }}>
            {graph.relations.map((label,i) => <option key={i} value={i}>{label}</option>)}
          </select>
        </label>
        {duplicate && <p role="alert">This link already exists.</p>}
        {connect.isError && <p role="alert">{connect.error.message}</p>}
      </div>}
      onConfirm={() => {
          if (duplicate || connect.isPending) return;
          connect.mutate({graph:graph.id, group, ...draft}, { onSuccess: () => {
            setDraft(null);
            setRevision(value => value + 1);
            inspect(draft.source, true);
            void refresh();
          }});
        }} />}
      {loaded.nodes.length > 0
        ? <${GraphCanvas} nodes={loaded.nodes} edges={loaded.edges} columnField={graph.columnField}
            selected={selected} center={selection?.center ?? 0} paths={paths}
            dial={dial} sectors={graph.sectors} sector={sector} onSector={showSector} onConnect={startLink}
            onSelect={id => {
              if (dial && selected === id) close();
              else if (!linkMode) inspect(id,false);
              else if (!source) setSource(id);
              else startLink(source,id);
            }}>
      {selected !== null && (record
        ? <${GraphDetails} key={JSON.stringify([record.id,revision])} onSaved={saved} model={graph.model} record={record} links={neighborhood?.links ?? []}
            onClose={close} onDeleted={() => {
              close();
              setSource(undefined);
              setLoaded(current => ({
                ...current, nodes: current.nodes.filter(node => node.id !== record.id),
                edges: current.edges.filter(edge => edge.source !== record.id && edge.target !== record.id),
              }));
              void refresh();
            }} onExpand={() => setSelection((current) => current && { ...current, expand: true })}
            onFollow={(link) => link.outsideGroup ? onSwitchToAll(link.id) : inspect(link.id, true)}
            onRetry={() => void detail.refetch()} pending={detail.isPending} error={detail.error?.message}
            focus={selection?.focus ?? 0} partial={loaded.partial || !!paths?.partial || !!neighborhood?.partial} />
        : <p role={detail.isError ? "alert" : "status"} className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            {detail.isError ? <>{detail.error.message} <button onClick={() => void detail.refetch()}>Try again</button> <button onClick={close}>Close</button></> : "Loading selected record…"}
          </p>)}
        </${GraphCanvas}>
        : <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">No records match this graph and group.</p>}
  </>;
}
`.toString({ prefix: '"use client";' });
}
