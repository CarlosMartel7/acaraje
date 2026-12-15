import { code, imp } from "ts-poet";

const Graph = imp("Graph@@dagrejs/dagre");
const layout = imp("layout@@dagrejs/dagre");

/**
 * lib/schema-diagram-layout.ts: the Models diagram's automatic positions. Cards linked by an edge
 * are arranged by Dagre, referenced tables to the left of the tables that reference them; cards
 * with no edge are set out in a grid below, so a schema with many isolated tables keeps a
 * readable shape. Sizes come from the column count, with the same constants the card renders
 * with, so Dagre spaces the cards as they are drawn. The same diagram always gets the same layout.
 */
export const writeSchemaDiagramLayoutLib = () => code`
/** Card geometry, in pixels: the card component renders with exactly these sizes. */
export const CARD_WIDTH = 280;
export const CARD_HEADER_HEIGHT = 44;
export const CARD_ROW_HEIGHT = 28;
export const CARD_PADDING = 8;

const NODE_GAP = 48;
const RANK_GAP = 140;
const GRID_GAP = 48;

export type Position = { x: number; y: number };

export function cardHeight(card: SchemaDiagram.Card): number {
  return CARD_HEADER_HEIGHT + Math.max(card.columns.length, 1) * CARD_ROW_HEIGHT + CARD_PADDING;
}

/** The top-left corner of every card, keyed by card id. */
export function layoutDiagram(diagram: SchemaDiagram.Diagram): Map<string, Position> {
  const positions = new Map<string, Position>();
  const linked = new Set(diagram.edges.flatMap((edge) => [edge.source, edge.target]));

  const graph = new ${Graph}();
  graph.setGraph({ rankdir: "LR", nodesep: NODE_GAP, ranksep: RANK_GAP, marginx: 0, marginy: 0 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const card of diagram.cards) {
    if (linked.has(card.id)) graph.setNode(card.id, { width: CARD_WIDTH, height: cardHeight(card) });
  }
  // From the referenced card to the referencing one; a self-relation doesn't change the ranking.
  for (const edge of diagram.edges) {
    if (edge.source !== edge.target) graph.setEdge(edge.target, edge.source);
  }
  ${layout}(graph);

  let bottom = 0;
  let right = 0;
  for (const card of diagram.cards) {
    if (!linked.has(card.id)) continue;
    const node = graph.node(card.id);
    // Dagre gives the centre; React Flow places a card by its top-left corner.
    const position = { x: node.x - CARD_WIDTH / 2, y: node.y - cardHeight(card) / 2 };
    positions.set(card.id, position);
    bottom = Math.max(bottom, position.y + cardHeight(card));
    right = Math.max(right, position.x + CARD_WIDTH);
  }

  // Isolated cards: rows as wide as the linked graph (at least four cards), in metadata order.
  const isolated = diagram.cards.filter((card) => !linked.has(card.id));
  const perRow = Math.max(4, Math.floor((right + GRID_GAP) / (CARD_WIDTH + GRID_GAP)));
  let y = positions.size > 0 ? bottom + RANK_GAP : 0;
  for (let start = 0; start < isolated.length; start += perRow) {
    const row = isolated.slice(start, start + perRow);
    row.forEach((card, i) => positions.set(card.id, { x: i * (CARD_WIDTH + GRID_GAP), y }));
    y += Math.max(...row.map(cardHeight)) + GRID_GAP;
  }
  return positions;
}
`;

export default writeSchemaDiagramLayoutLib;
