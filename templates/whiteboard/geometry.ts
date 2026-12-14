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

export const gridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(" + GRID_COLUMNS + ", minmax(0, 1fr))",
  gridAutoRows: ROW_HEIGHT + "px",
  gap: GRID_GAP,
};

/** Where a rectangle sits in the CSS grid (lines are 1-based). */
export function areaStyle(rect: Rect): CSSProperties {
  return {
    gridColumn: rect.column + 1 + " / span " + rect.columns,
    gridRow: rect.row + 1 + " / span " + rect.rows,
  };
}
`);

export default writeWhiteboardGeometry;
