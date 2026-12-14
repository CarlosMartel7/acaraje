import { registrySource } from "../registry/source";

// The Whiteboard editor: the grid, the piece picker, and the inspector of the selected piece.
// All state lives here; the canvas, picker and inspector only render it.
export const writeWhiteboardEditor = registrySource(`
import { useState } from "react";

import {
  type Board,
  type Cell,
  EMPTY_BOARD,
  type Placement,
  gridRows,
  placePiece,
  placementAt,
  propsFor,
  removePlacement,
  updatePlacement,
} from "./board";
import { areaStyle, gridStyle } from "./geometry";
import { Inspector } from "./inspector";
import { GRID_COLUMNS, PIECES, type PieceDefinition } from "./pieces";
import { Picker } from "./picker";

type Selection = { kind: "cell"; cell: Cell } | { kind: "piece"; key: string } | null;

const pieceById = (id: string) => PIECES.find((piece) => piece.id === id);

export function WhiteboardEditor() {
  const [board, setBoard] = useState<Board>(EMPTY_BOARD);
  const [selection, setSelection] = useState<Selection>(null);
  const [message, setMessage] = useState<string | null>(null);

  const selected = selection?.kind === "piece" ? board.placements.find((placement) => placement.key === selection.key) : undefined;
  const selectedPiece = selected ? pieceById(selected.pieceId) : undefined;

  const pick = (piece: PieceDefinition) => {
    if (selection?.kind !== "cell") return;
    const result = placePiece(board, piece, selection.cell);
    if (!result.ok) {
      setMessage(result.reason);
      return;
    }
    setBoard(result.board);
    setSelection({ kind: "piece", key: result.placement.key });
    setMessage(null);
  };

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Whiteboard</h1>
        <p className="text-sm text-muted-foreground">
          Click an empty cell to add a chart, card or block with sample data, then edit its text and note. This route
          only exists in development.
        </p>
      </header>
      {message ? (
        <p role="alert" className="rounded-lg border border-destructive/40 px-3 py-2 text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
        <Canvas
          board={board}
          selectedKey={selected?.key}
          selectedCell={selection?.kind === "cell" ? selection.cell : undefined}
          onSelectCell={(cell) => {
            setSelection({ kind: "cell", cell });
            setMessage(null);
          }}
          onSelectPiece={(key) => setSelection({ kind: "piece", key })}
        />
        <aside className="w-full shrink-0 rounded-xl border border-border p-4 xl:sticky xl:top-6 xl:w-80">
          {selection?.kind === "cell" ? (
            <Picker cell={selection.cell} onPick={pick} onCancel={() => setSelection(null)} />
          ) : selected && selectedPiece ? (
            <Inspector
              placement={selected}
              piece={selectedPiece}
              onChange={(patch) => setBoard((current) => updatePlacement(current, selected.key, patch))}
              onRemove={() => {
                setBoard((current) => removePlacement(current, selected.key));
                setSelection(null);
              }}
              onClose={() => setSelection(null)}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {board.placements.length === 0 ? "Click an empty cell to add the first piece." : "Select a piece to edit it, or click an empty cell to add another."}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

interface CanvasProps {
  board: Board;
  selectedKey?: string;
  selectedCell?: Cell;
  onSelectCell: (cell: Cell) => void;
  onSelectPiece: (key: string) => void;
}

function Canvas({ board, selectedKey, selectedCell, onSelectCell, onSelectPiece }: CanvasProps) {
  const rows = gridRows(board);
  const freeCells: Cell[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < GRID_COLUMNS; column++) {
      if (!placementAt(board, { column, row })) freeCells.push({ column, row });
    }
  }
  return (
    <div className="min-w-0 flex-1 rounded-xl border border-dashed border-border p-4" style={gridStyle} aria-label="Whiteboard grid">
      {freeCells.map((cell) => {
        const active = selectedCell?.column === cell.column && selectedCell.row === cell.row;
        return (
          <button
            key={cell.column + ":" + cell.row}
            type="button"
            style={areaStyle({ ...cell, columns: 1, rows: 1 })}
            className={
              "rounded-lg border border-dashed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring " +
              (active ? "border-primary bg-primary/10" : "border-transparent hover:border-border hover:bg-muted/40")
            }
            aria-label={"Add a piece at column " + (cell.column + 1) + ", row " + (cell.row + 1)}
            aria-pressed={active}
            onClick={() => onSelectCell(cell)}
          />
        );
      })}
      {board.placements.map((placement) => (
        <PlacedPiece key={placement.key} placement={placement} selected={placement.key === selectedKey} onSelect={() => onSelectPiece(placement.key)} />
      ))}
    </div>
  );
}

function PlacedPiece({ placement, selected, onSelect }: { placement: Placement; selected: boolean; onSelect: () => void }) {
  const piece = pieceById(placement.pieceId);
  if (!piece) return null;
  const Component = piece.component;
  return (
    <div
      role="button"
      tabIndex={0}
      style={areaStyle(placement)}
      className={
        "relative min-h-0 overflow-hidden rounded-xl outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring " +
        (selected ? "ring-2 ring-primary" : "")
      }
      aria-label={"Edit " + (placement.fields.title ?? piece.title)}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      <Component {...propsFor(piece, placement)} />
    </div>
  );
}
`, { client: true });

export default writeWhiteboardEditor;
