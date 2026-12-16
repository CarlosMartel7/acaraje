import { registrySource } from "../registry/source";

// The Whiteboard's draft: which pieces sit where, with what text, variant and note. Pure
// functions over plain data, shared by the editor (and, through propsFor, by the exporter), so
// the preview and the exported page always give a piece the same props.
export const writeWhiteboardBoard = registrySource(`
import { GRID_COLUMNS, type JsonValue, type PieceDefinition } from "./pieces";

/** A grid position: 0-based column (of GRID_COLUMNS) and row. */
export interface Cell {
  column: number;
  row: number;
}

export interface Rect extends Cell {
  columns: number;
  rows: number;
}

/** One piece placed on the board. */
export interface Placement extends Rect {
  key: string;
  pieceId: string;
  variantId: string;
  /** The edited text of each of the piece's fields. */
  fields: Record<string, string>;
  /** A private note for whoever turns the export into a real dashboard; never rendered. */
  note: string;
}

export interface Board {
  placements: Placement[];
}

export const EMPTY_BOARD: Board = { placements: [] };

export function overlaps(a: Rect, b: Rect): boolean {
  return a.column < b.column + b.columns && b.column < a.column + a.columns && a.row < b.row + b.rows && b.row < a.row + a.rows;
}

/** Whether \`rect\` lies inside the grid's columns and overlaps no placement other than \`ignoreKey\`. */
export function fits(board: Board, rect: Rect, ignoreKey?: string): boolean {
  if (rect.column < 0 || rect.row < 0 || rect.columns < 1 || rect.rows < 1) return false;
  if (rect.column + rect.columns > GRID_COLUMNS) return false;
  return board.placements.every((placement) => placement.key === ignoreKey || !overlaps(placement, rect));
}

/** The placement covering \`cell\`, if any. */
export function placementAt(board: Board, cell: Cell): Placement | undefined {
  return board.placements.find((placement) => overlaps(placement, { ...cell, columns: 1, rows: 1 }));
}

/** How many rows the grid shows: every placement plus room to add below, at least \`minimum\`. */
export function gridRows(board: Board, spare = 2, minimum = 6): number {
  const bottom = board.placements.reduce((max, placement) => Math.max(max, placement.row + placement.rows), 0);
  return Math.max(minimum, bottom + spare);
}

function nextKey(board: Board): string {
  const used = board.placements.map((placement) => Number(placement.key.replace(/^piece-/, ""))).filter(Number.isFinite);
  return "piece-" + (used.length === 0 ? 1 : Math.max(...used) + 1);
}

export type PlaceResult = { ok: true; board: Board; placement: Placement } | { ok: false; reason: string };

/**
 * Places a new piece with its top-left corner at \`cell\`: at its default size when that fits,
 * otherwise at the largest size down to its minimum that does.
 */
export function placePiece(board: Board, piece: PieceDefinition, cell: Cell, variantId = piece.variants[0].id): PlaceResult {
  const min = minimumFor(piece, variantId);
  const widest = Math.min(piece.size.columns, GRID_COLUMNS - cell.column);
  for (let columns = widest; columns >= min.columns; columns--) {
    for (let rows = piece.size.rows; rows >= min.rows; rows--) {
      const rect = { ...cell, columns, rows };
      if (!fits(board, rect)) continue;
      const placement: Placement = {
        key: nextKey(board),
        pieceId: piece.id,
        variantId,
        ...rect,
        fields: fieldsFor(piece, variantId),
        note: "",
      };
      return { ok: true, board: { placements: [...board.placements, placement] }, placement };
    }
  }
  return {
    ok: false,
    reason: piece.title + " needs at least " + minimumSize(piece, variantId) + " of free space from this cell.",
  };
}

export function minimumFor(piece: PieceDefinition, variantId = piece.variants[0].id) {
  return piece.variants.find(variant => variant.id === variantId)?.minSize ?? piece.minSize;
}

export function minimumSize(piece: PieceDefinition, variantId?: string, separator = " by "): string {
  const { columns, rows } = minimumFor(piece, variantId);
  return columns + (columns === 1 ? " column" : " columns") + separator + rows + (rows === 1 ? " row" : " rows");
}

export type MoveResult = { ok: true; board: Board } | { ok: false; reason: string };

/**
 * Moves or resizes a placement to \`rect\`. A rectangle outside the grid, below the piece's
 * minimum size or over another piece is rejected, and the board stays as it was.
 */
export function placeAt(board: Board, piece: PieceDefinition, key: string, rect: Rect): MoveResult {
  const variantId = board.placements.find(placement => placement.key === key)?.variantId;
  const min = minimumFor(piece, variantId);
  if (rect.columns < min.columns || rect.rows < min.rows) {
    return { ok: false, reason: piece.title + " can't be smaller than " + minimumSize(piece, variantId) + "." };
  }
  if (rect.row < 0) return { ok: false, reason: "Pieces can't go above the grid's first row." };
  if (rect.column < 0 || rect.column + rect.columns > GRID_COLUMNS) {
    return { ok: false, reason: "Pieces must stay inside the grid's " + GRID_COLUMNS + " columns." };
  }
  if (!fits(board, rect, key)) return { ok: false, reason: "That space is taken by another piece, so it went back to where it was." };
  return { ok: true, board: updatePlacement(board, key, rect) };
}

/** A placement's rectangle with its top-left corner at \`cell\`, keeping its size. */
export function movedTo(placement: Rect, cell: Cell): Rect {
  return { column: cell.column, row: cell.row, columns: placement.columns, rows: placement.rows };
}

/** A placement's rectangle stretched so its bottom-right corner is \`cell\`. */
export function resizedTo(placement: Rect, cell: Cell): Rect {
  return {
    column: placement.column,
    row: placement.row,
    columns: Math.max(1, cell.column - placement.column + 1),
    rows: Math.max(1, cell.row - placement.row + 1),
  };
}

/**
 * The order pieces stack in on narrow screens: top to bottom, then left to right, by their
 * top-left corner on the desktop grid.
 */
export function readingOrder<T extends Cell>(placements: T[]): T[] {
  return [...placements].sort((a, b) => a.row - b.row || a.column - b.column);
}

/** Preserve edited text when switching between layouts with different starter copy. */
export function fieldsFor(piece: PieceDefinition, variantId: string, previous?: Placement): Record<string, string> {
  const defaults = (id: string) => ({ ...piece.defaults, ...piece.variants.find(v => v.id === id)?.defaults });
  const fields = defaults(variantId);
  if (previous) {
    const before = defaults(previous.variantId);
    for (const [name, value] of Object.entries(previous.fields)) {
      if (value !== before[name]) fields[name] = value;
    }
  }
  return fields;
}

export function updatePlacement(board: Board, key: string, patch: Partial<Omit<Placement, "key" | "pieceId">>): Board {
  return { placements: board.placements.map((placement) => (placement.key === key ? { ...placement, ...patch } : placement)) };
}

export function removePlacement(board: Board, key: string): Board {
  return { placements: board.placements.filter((placement) => placement.key !== key) };
}

/**
 * The props a placed piece renders with: its samples, then its variant's props, then its edited
 * text. The note is never a prop.
 */
export function propsFor(piece: PieceDefinition, placement: Pick<Placement, "variantId" | "fields"> & Partial<Pick<Placement, "columns" | "rows">>): Record<string, JsonValue> {
  const variant = piece.variants.find((candidate) => candidate.id === placement.variantId) ?? piece.variants[0];
  const columns = placement.columns ?? piece.size.columns;
  const rows = placement.rows ?? piece.size.rows;
  const compact = (piece.id === "metric-card" && (columns === 1 || rows === 1)) ||
    (piece.id === "trend-card" && (columns < 3 || rows < 3));
  return { ...piece.samples, ...variant.props, ...placement.fields, ...(compact ? { compact: true } : {}) };
}
`);

export default writeWhiteboardBoard;
