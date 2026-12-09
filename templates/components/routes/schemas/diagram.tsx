import { code, imp } from "ts-poet";

const useMemo = imp("useMemo@react")
const ReactFlow = imp("ReactFlow@@xyflow/react")
const ReactFlowProvider = imp("ReactFlowProvider@@xyflow/react")
const Background = imp("Background@@xyflow/react")
const BackgroundVariant = imp("BackgroundVariant@@xyflow/react")
const Controls = imp("Controls@@xyflow/react")
const MarkerType = imp("MarkerType@@xyflow/react")
const FlowEdge = imp("t:Edge:FlowEdge@@xyflow/react")
const NodeTypes = imp("t:NodeTypes@@xyflow/react")
const Card = imp("Card@@/components/ui/card")
const Skeleton = imp("Skeleton@@/components/ui/skeleton")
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
 */
export const writeSchemaDiagramView = () => code`
const nodeTypes: ${NodeTypes} = { card: ${DiagramCard} };

export type EdgeData = { relationship: SchemaDiagram.Edge };

/** Which side of each card an edge uses: the sides facing each other, or the right side for a self-relation. */
function sidesOf(source: { x: number }, target: { x: number }, self: boolean): { source: ${HandleSide}; target: ${HandleSide} } {
  if (self) return { source: "right", target: "right" };
  return source.x > target.x ? { source: "left", target: "right" } : { source: "right", target: "left" };
}

/** React Flow edges for the diagram's relationships, attached by the cards' current positions. */
export function flowEdges(diagram: SchemaDiagram.Diagram, positions: Map<string, { x: number; y: number }>): ${FlowEdge}<EdgeData>[] {
  return diagram.edges.flatMap((relationship) => {
    const source = positions.get(relationship.source);
    const target = positions.get(relationship.target);
    if (!source || !target) return [];
    const sides = sidesOf(
      { x: source.x + ${CARD_WIDTH} / 2 },
      { x: target.x + ${CARD_WIDTH} / 2 },
      relationship.source === relationship.target,
    );
    const base = {
      source: relationship.source,
      target: relationship.target,
      data: { relationship },
      markerEnd: { type: ${MarkerType}.ArrowClosed, width: 16, height: 16 },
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

// Acarajé's theme for React Flow's own parts (canvas, edges, labels, controls).
const flowTheme = {
  "--xy-background-color": "transparent",
  "--xy-background-pattern-color": "hsl(var(--border))",
  "--xy-edge-stroke": "hsl(var(--muted-foreground))",
  "--xy-edge-stroke-width": "1.5",
  "--xy-edge-label-background-color": "hsl(var(--card))",
  "--xy-edge-label-color": "hsl(var(--muted-foreground))",
  "--xy-controls-button-background-color": "hsl(var(--card))",
  "--xy-controls-button-background-color-hover": "hsl(var(--accent))",
  "--xy-controls-button-color": "hsl(var(--foreground))",
  "--xy-controls-button-border-color": "hsl(var(--border))",
} as React.CSSProperties;

function DiagramCanvas({ schemas, relations }: { schemas: Schema.SchemasResponse; relations: Relations.RelationsData }) {
  const diagram = ${useMemo}(() => ${schemaDiagram}(schemas, relations), [schemas, relations]);
  const positions = ${useMemo}(() => ${layoutDiagram}(diagram), [diagram]);
  const nodes = ${useMemo}<${DiagramCardNode}[]>(
    () => diagram.cards.map((card) => ({ id: card.id, type: "card", position: positions.get(card.id)!, data: { card } })),
    [diagram, positions],
  );
  const edges = ${useMemo}(() => flowEdges(diagram, positions), [diagram, positions]);

  return (
    <${ReactFlow}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      colorMode="dark"
      style={flowTheme}
      fitView
      fitViewOptions={{ padding: 0.08 }}
      minZoom={0.05}
      maxZoom={2}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      onlyRenderVisibleElements
    >
      <${Background} variant={${BackgroundVariant}.Dots} gap={20} size={1} />
      <${Controls} showInteractive={false} showFitView={false} />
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
