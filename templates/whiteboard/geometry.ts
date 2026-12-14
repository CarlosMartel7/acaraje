import { registrySource } from "../registry/source";

// The grid's measurements, shared by the editor and the exported pages so a piece is exactly as
// tall in both.
export const writeWhiteboardGeometry = registrySource(`
import type { CSSProperties } from "react";

import type { Rect } from "./board";
import { GRID_COLUMNS } from "./pieces";

/** Height of one grid row, in pixels. */
export const ROW_HEIGHT = 96;
/** Space between rows and columns, in pixels. */
export const GRID_GAP = 16;

/** Inner padding of the editor's grid, in pixels. */
export const GRID_PADDING = 16;

export const gridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(" + GRID_COLUMNS + ", minmax(0, 1fr))",
  gridAutoRows: ROW_HEIGHT + "px",
  gap: GRID_GAP,
  padding: GRID_PADDING,
};

/**
 * The width from which pages use the eight-column grid (Tailwind's \`lg\`); narrower screens stack
 * the pieces in reading order.
 */
export const DESKTOP_MIN_WIDTH = 1024;

/** A piece's height in pixels: its rows plus the gaps between them. Mobile keeps the same height. */
export function pieceHeight(rows: number): number {
  return rows * ROW_HEIGHT + (rows - 1) * GRID_GAP;
}

/** The grid cell under a point, given the grid's bounding box (its padding included). */
export function cellFromPoint(
  box: { left: number; top: number; width: number },
  x: number,
  y: number,
  padding: number = GRID_PADDING,
): { column: number; row: number } {
  const columnWidth = (box.width - 2 * padding - GRID_GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS;
  const column = Math.floor((x - box.left - padding + GRID_GAP / 2) / (columnWidth + GRID_GAP));
  const row = Math.floor((y - box.top - padding + GRID_GAP / 2) / (ROW_HEIGHT + GRID_GAP));
  return { column: Math.min(GRID_COLUMNS - 1, Math.max(0, column)), row: Math.max(0, row) };
}

/** Where a rectangle sits in the CSS grid (lines are 1-based). */
export function areaStyle(rect: Rect): CSSProperties {
  return {
    gridColumn: rect.column + 1 + " / span " + rect.columns,
    gridRow: rect.row + 1 + " / span " + rect.rows,
  };
}
`);

export default writeWhiteboardGeometry;
