import { code, imp } from "ts-poet";

const useCallback = imp("useCallback@react")
const useEffect = imp("useEffect@react")
const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const Link = imp("Link=next/link")
const ReactFlow = imp("ReactFlow@@xyflow/react")
const ReactFlowProvider = imp("ReactFlowProvider@@xyflow/react")
const Background = imp("Background@@xyflow/react")
const BackgroundVariant = imp("BackgroundVariant@@xyflow/react")
const Controls = imp("Controls@@xyflow/react")
const Panel = imp("Panel@@xyflow/react")
const MarkerType = imp("MarkerType@@xyflow/react")
const applyNodeChanges = imp("applyNodeChanges@@xyflow/react")
const useReactFlow = imp("useReactFlow@@xyflow/react")
const FlowEdge = imp("t:Edge:FlowEdge@@xyflow/react")
const NodeChange = imp("t:NodeChange@@xyflow/react")
const EdgeChange = imp("t:EdgeChange@@xyflow/react")
const NodeTypes = imp("t:NodeTypes@@xyflow/react")
const Maximize = imp("Maximize@lucide-react")
const X = imp("X@lucide-react")
const Button = imp("Button@@/components/ui/button")
const Card = imp("Card@@/components/ui/card")
const Skeleton = imp("Skeleton@@/components/ui/skeleton")
const acarajePath = imp("acarajePath@@/lib/acaraje-routes")
const useRelations = imp("useRelations@@/query/hooks/use-relations")
const schemaDiagram = imp("schemaDiagram@@/lib/schema-diagram")
const layoutDiagram = imp("layoutDiagram@@/lib/schema-diagram-layout")
const CARD_WIDTH = imp("CARD_WIDTH@@/lib/schema-diagram-layout")
const DiagramCard = imp("DiagramCard@./diagram-card")
const DiagramCardNode = imp("t:DiagramCardNode@./diagram-card")
const HandleSide = imp("t:HandleSide@./diagram-card")
const handleId = imp("handleId@./diagram-card")

/**
 * components/routes/schemas/diagram.tsx: the Models diagram. Every model and database-only table
 * is a card; every relationship is an edge, one line per column pair (a composite key draws one
 * line per pair) or, when the column mapping is unavailable, one line between the cards, labelled
 * so. Built only from the Schemas and Relations responses the panel already loads.
 *
 * Selecting a card or a relationship emphasises it, its columns and its links, and dims the rest:
 * nothing leaves the canvas. Verified keys are solid lines and unverified ones dashed, and the
 * selection says which in words. Dragging a card moves it for this view only; opening the diagram
 * again lays it out afresh.
 */
export const writeSchemaDiagramView = () => code`
const nodeTypes: ${NodeTypes} = { card: ${DiagramCard} };

export type EdgeData = { relationship: SchemaDiagram.Edge };

export type Selection = { kind: "card"; id: string } | { kind: "relationship"; id: string } | null;

/** What a selection emphasises: its cards, its relationships and, per card, its columns. */
export type Emphasis = { cards: Set<string>; relationships: Set<string>; columns: Map<string, Set<string>> };

/** Which side of each card an edge uses: the sides facing each other, or the right side for a self-relation. */
function sidesOf(source: { x: number }, target: { x: number }, self: boolean): { source: ${HandleSide}; target: ${HandleSide} } {
  if (self) return { source: "right", target: "right" };
  return source.x > target.x ? { source: "left", target: "right" } : { source: "right", target: "left" };
}

const PROVENANCE_DASH: Record<SchemaDiagram.Provenance, string | undefined> = { verified: undefined, unverified: "6 4" };

/**
 * React Flow edges for the diagram's relationships, attached by the cards' current positions:
 * solid when verified, dashed when not, and emphasised or dimmed by the selection.
 */
export function flowEdges(
  diagram: SchemaDiagram.Diagram,
  positions: Map<string, { x: number; y: number }>,
  emphasis: Emphasis | null = null,
): ${FlowEdge}<EdgeData>[] {
  return diagram.edges.flatMap((relationship) => {
    const source = positions.get(relationship.source);
    const target = positions.get(relationship.target);
    if (!source || !target) return [];
    const sides = sidesOf(
      { x: source.x + ${CARD_WIDTH} / 2 },
      { x: target.x + ${CARD_WIDTH} / 2 },
      relationship.source === relationship.target,
    );
    const emphasised = emphasis?.relationships.has(relationship.id) ?? false;
    const dimmed = emphasis !== null && !emphasised;
    const base = {
      source: relationship.source,
      target: relationship.target,
      data: { relationship },
      zIndex: emphasised ? 1 : 0,
      markerEnd: { type: ${MarkerType}.ArrowClosed, width: 16, height: 16, color: emphasised ? "hsl(var(--primary))" : undefined },
      style: {
        strokeDasharray: PROVENANCE_DASH[relationship.provenance],
        stroke: emphasised ? "hsl(var(--primary))" : undefined,
        strokeWidth: emphasised ? 2.5 : undefined,
        opacity: dimmed ? 0.15 : 1,
      },
      ariaLabel: relationship.label + " (" + relationship.provenance + ")",
    };
    if (relationship.precision === "tables") {
      return [{
        ...base,
        id: relationship.id,
        sourceHandle: ${handleId}(null, "source", sides.source),
        targetHandle: ${handleId}(null, "target", sides.target),
        label: "column mapping unavailable",
      }];
    }
    return relationship.pairs.map((pair, i) => ({
      ...base,
      id: relationship.id + "#" + i,
      sourceHandle: ${handleId}(pair.from, "source", sides.source),
      targetHandle: ${handleId}(pair.to, "target", sides.target),
    }));
  });
}

/** What a selected card or relationship emphasises; null when nothing is selected. */
export function emphasisOf(diagram: SchemaDiagram.Diagram, selection: Selection): Emphasis | null {
  if (!selection) return null;
  const relationships =
    selection.kind === "card"
      ? diagram.edges.filter((edge) => edge.source === selection.id || edge.target === selection.id)
      : diagram.edges.filter((edge) => edge.id === selection.id);
  const cards = new Set(relationships.flatMap((edge) => [edge.source, edge.target]));
  if (selection.kind === "card") cards.add(selection.id);
  const columns = new Map<string, Set<string>>();
  const mark = (card: string, column: string) => (columns.get(card) ?? columns.set(card, new Set()).get(card)!).add(column);
  for (const edge of relationships) {
    for (const pair of edge.pairs) {
      mark(edge.source, pair.from);
      mark(edge.target, pair.to);
    }
  }
  return { cards, relationships: new Set(relationships.map((edge) => edge.id)), columns };
}

/** The selection, in words: provenance is always stated, never shown by colour or line style alone. */
const PROVENANCE_TEXT: Record<SchemaMetadata.Provenance | "none", string> = {
  match: "Verified: the database has this foreign key as the schema declares it.",
  differs: "Verified: the database has this foreign key, but some details differ from the schema.",
  "verified-only": "Verified: the database has this foreign key; the schema doesn't declare it.",
  "declared-only": "Unverified: declared in the schema, but the database doesn't have this foreign key.",
  unverified: "Unverified: declared in the schema; the database catalog hasn't confirmed it.",
  none: "Unverified: no foreign key in the schema or the database backs this relation.",
};

function listHref(card: SchemaDiagram.Card): string {
  const params = new URLSearchParams({ tab: "models" });
  if (card.model !== null) params.set("model", card.model);
  else if (card.table !== null) {
    params.set("table", card.table);
    if (card.schema !== null) params.set("schema", card.schema);
  }
  return ${acarajePath}("/schemas") + "?" + params.toString();
}

function SelectionDetails({ diagram, selection, onClear }: { diagram: SchemaDiagram.Diagram; selection: Exclude<Selection, null>; onClear: () => void }) {
  const cardById = new Map(diagram.cards.map((card) => [card.id, card]));
  const title = (id: string) => cardById.get(id)?.title ?? id;

  let body: React.ReactNode;
  if (selection.kind === "card") {
    const card = cardById.get(selection.id);
    if (!card) return null;
    const related = diagram.edges.filter((edge) => edge.source === card.id || edge.target === card.id);
    body = (
      <>
        <p className="text-sm font-semibold">{card.title}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {card.columns.length} columns · {related.length} {related.length === 1 ? "relationship" : "relationships"}
          {card.model === null && " · in the database only"}
        </p>
        <${Button} asChild variant="outline" size="sm" className="mt-3">
          <${Link} href={listHref(card)}>Open in List</${Link}>
        </${Button}>
      </>
    );
  } else {
    const edge = diagram.edges.find((e) => e.id === selection.id);
    if (!edge) return null;
    body = (
      <>
        <p className="text-sm font-semibold">{edge.label}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {title(edge.source)} → {title(edge.target)}
          {edge.type && " · " + edge.type}
          {edge.name && " · " + edge.name}
        </p>
        <p className="mt-2 text-[11px]">{PROVENANCE_TEXT[edge.status ?? "none"]}</p>
        {edge.differences.length > 0 && <p className="mt-1 text-[11px] text-muted-foreground">Differs in: {edge.differences.join(", ")}.</p>}
        {edge.precision === "columns" ? (
          <ul className="mt-2 space-y-0.5 font-mono text-[11px]">
            {edge.pairs.map((pair) => (
              <li key={pair.from + ">" + pair.to}>{pair.from} → {pair.to}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[11px] text-muted-foreground">The column mapping is unavailable: only the two tables are known.</p>
        )}
        <${Button} asChild variant="outline" size="sm" className="mt-3">
          <${Link} href={${acarajePath}("/relations")}>View in Relations</${Link}>
        </${Button}>
      </>
    );
  }

  return (
    <div className="w-72 rounded-lg bg-card p-3.5 shadow-lg ring-1 ring-border" role="status" aria-live="polite">
      <div className="flex justify-end">
        <button type="button" onClick={onClear} aria-label="Clear selection" className="-mr-1 -mt-1 rounded p-1 text-muted-foreground hover:text-foreground">
          <${X} className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="-mt-4">{body}</div>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-4 rounded-lg bg-card px-3 py-2 text-[11px] text-muted-foreground ring-1 ring-border">
      <span className="flex items-center gap-1.5">
        <svg width="28" height="6" aria-hidden><line x1="0" y1="3" x2="28" y2="3" stroke="currentColor" strokeWidth="1.5" /></svg>
        verified
      </span>
      <span className="flex items-center gap-1.5">
        <svg width="28" height="6" aria-hidden><line x1="0" y1="3" x2="28" y2="3" stroke="currentColor" strokeWidth="1.5" strokeDasharray="6 4" /></svg>
        unverified
      </span>
    </div>
  );
}

// Acarajé's theme for React Flow's own parts (canvas, edges, labels, controls).
const flowTheme = {
  "--xy-background-color": "transparent",
  "--xy-background-pattern-color": "hsl(var(--border))",
  "--xy-edge-stroke": "hsl(var(--muted-foreground))",
  "--xy-edge-stroke-width": "1.5",
  "--xy-edge-stroke-selected": "hsl(var(--primary))",
  "--xy-edge-label-background-color": "hsl(var(--card))",
  "--xy-edge-label-color": "hsl(var(--muted-foreground))",
  "--xy-controls-button-background-color": "hsl(var(--card))",
  "--xy-controls-button-background-color-hover": "hsl(var(--accent))",
  "--xy-controls-button-color": "hsl(var(--foreground))",
  "--xy-controls-button-border-color": "hsl(var(--border))",
} as React.CSSProperties;

const FIT_VIEW = { padding: 0.08 };
const relationshipOf = (flowEdgeId: string) => flowEdgeId.replace(/#\\d+$/, "");

function DiagramCanvas({ schemas, relations }: { schemas: Schema.SchemasResponse; relations: Relations.RelationsData }) {
  const { fitView } = ${useReactFlow}();
  const diagram = ${useMemo}(() => ${schemaDiagram}(schemas, relations), [schemas, relations]);
  // Automatic positions; dragged positions live in the nodes state until the diagram is opened again.
  const layout = ${useMemo}(() => ${layoutDiagram}(diagram), [diagram]);
  const initialNodes = ${useMemo}<${DiagramCardNode}[]>(
    () => diagram.cards.map((card) => ({ id: card.id, type: "card", position: layout.get(card.id)!, data: { card, emphasis: "normal", columns: [] } })),
    [diagram, layout],
  );
  const [nodes, setNodes] = ${useState}(initialNodes);
  ${useEffect}(() => setNodes(initialNodes), [initialNodes]);

  const [selection, setSelection] = ${useState}<Selection>(null);
  // A selection whose card or relationship left the metadata (after a refresh) selects nothing.
  const live =
    selection && (selection.kind === "card" ? diagram.cards.some((c) => c.id === selection.id) : diagram.edges.some((e) => e.id === selection.id))
      ? selection
      : null;
  const emphasis = ${useMemo}(() => emphasisOf(diagram, live), [diagram, live]);

  const positions = ${useMemo}(() => new Map(nodes.map((node) => [node.id, node.position])), [nodes]);
  const edges = ${useMemo}(() => flowEdges(diagram, positions, emphasis), [diagram, positions, emphasis]);
  const shownNodes = ${useMemo}(
    () =>
      nodes.map((node) => ({
        ...node,
        selected: live?.kind === "card" && live.id === node.id,
        data: {
          ...node.data,
          emphasis: !emphasis ? "normal" : live?.kind === "card" && live.id === node.id ? "selected" : emphasis.cards.has(node.id) ? "related" : "dimmed",
          columns: [...(emphasis?.columns.get(node.id) ?? [])],
        },
      })) as ${DiagramCardNode}[],
    [nodes, emphasis, live],
  );

  // Positions (dragging) and selection (click or keyboard) arrive as changes; selection is kept here.
  const onNodesChange = ${useCallback}((changes: ${NodeChange}<${DiagramCardNode}>[]) => {
    setNodes((current) => ${applyNodeChanges}(changes.filter((change) => change.type !== "select"), current));
    const selected = changes.find((change) => change.type === "select" && change.selected);
    if (selected && selected.type === "select") setSelection({ kind: "card", id: selected.id });
  }, []);
  const onEdgesChange = ${useCallback}((changes: ${EdgeChange}<${FlowEdge}<EdgeData>>[]) => {
    const selected = changes.find((change) => change.type === "select" && change.selected);
    if (selected && selected.type === "select") setSelection({ kind: "relationship", id: relationshipOf(selected.id) });
  }, []);

  return (
    <${ReactFlow}
      nodes={shownNodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onPaneClick={() => setSelection(null)}
      colorMode="dark"
      style={flowTheme}
      fitView
      fitViewOptions={FIT_VIEW}
      minZoom={0.05}
      maxZoom={2}
      nodesConnectable={false}
      selectNodesOnDrag={false}
      deleteKeyCode={null}
      onlyRenderVisibleElements
    >
      <${Background} variant={${BackgroundVariant}.Dots} gap={20} size={1} />
      <${Controls} showInteractive={false} showFitView={false} />
      <${Panel} position="top-left">
        <${Button} variant="secondary" size="sm" onClick={() => fitView({ ...FIT_VIEW, duration: 300 })}>
          <${Maximize} className="h-3.5 w-3.5" aria-hidden />
          Fit all
        </${Button}>
      </${Panel}>
      <${Panel} position="bottom-right">
        <Legend />
      </${Panel}>
      {live && (
        <${Panel} position="top-right">
          <SelectionDetails diagram={diagram} selection={live} onClear={() => setSelection(null)} />
        </${Panel}>
      )}
    </${ReactFlow}>
  );
}

export function SchemaDiagramView({ schemas }: { schemas: Schema.SchemasResponse }) {
  const { data: relations, error } = ${useRelations}();
  return (
    <${Card} className="h-[calc(100vh-11rem)] min-h-[480px] overflow-hidden p-0">
      {relations ? (
        <${ReactFlowProvider}>
          <DiagramCanvas schemas={schemas} relations={relations} />
        </${ReactFlowProvider}>
      ) : error ? (
        <p className="flex h-full items-center justify-center px-6 text-center text-xs text-muted-foreground">The relations couldn't be loaded, so the diagram can't be drawn. Use the List view.</p>
      ) : (
        <div className="h-full p-4"><${Skeleton} className="h-full w-full" /></div>
      )}
    </${Card}>
  );
}
`.toString({ prefix: '"use client";\nimport "@xyflow/react/dist/style.css";' });

export default writeSchemaDiagramView;
