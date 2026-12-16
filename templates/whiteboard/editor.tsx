import { registrySource } from "../registry/source";

// The Whiteboard editor: the grid, the piece picker, and the inspector of the selected piece.
// All state lives here; the canvas, picker and inspector only render it.
//
// Pieces move by dragging their grip (or with the arrow keys) and resize from their corner (or
// with Shift and the arrow keys), snapping to the grid. A drop over another piece is rejected and
// the piece stays where it was. Mobile previews the same layout stacked in reading order.
export const writeWhiteboardEditor = registrySource(`
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { usePathname } from "next/navigation";

import {
  type Board,
  type Cell,
  EMPTY_BOARD,
  type Placement,
  type Rect,
  fits,
  gridRows,
  minimumFor,
  movedTo,
  placeAt,
  placePiece,
  placementAt,
  propsFor,
  readingOrder,
  removePlacement,
  resizedTo,
  updatePlacement,
} from "./board";
import { exportPage } from "./export";
import { type ExportStatus, ExportPanel } from "./export-panel";
import { areaStyle, cellFromPoint, gridStyle, insideGrid, pieceHeight, withinGrid } from "./geometry";
import { Inspector } from "./inspector";
import { WHITEBOARD_ID } from "./instance";
import { GRID_COLUMNS, PIECES, type PieceDefinition } from "./pieces";
import { Picker } from "./picker";
import {
  type DirectoryHandle,
  type WhiteboardInstance,
  destination,
  directoryPicker,
  downloadTsx,
  nextFreeRouteName,
  routeNameProblem,
  saveToProject,
} from "./save";

type Selection = { kind: "cell"; cell: Cell; expandedPieceId?: string } | { kind: "piece"; key: string } | null;
type View = "desktop" | "mobile";

/** A move or resize in progress: where the piece would land, and from which cell it was grabbed. */
interface Drag {
  key: string;
  mode: "move" | "resize";
  grab: Cell;
  rect: Rect;
}

const pieceById = (id: string) => PIECES.find((piece) => piece.id === id);

const ARROWS: Record<string, Cell> = {
  ArrowLeft: { column: -1, row: 0 },
  ArrowRight: { column: 1, row: 0 },
  ArrowUp: { column: 0, row: -1 },
  ArrowDown: { column: 0, row: 1 },
};

export function WhiteboardEditor() {
  const [board, setBoard] = useState<Board>(EMPTY_BOARD);
  const [selection, setSelection] = useState<Selection>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [view, setView] = useState<View>("desktop");
  const preview = useRef<HTMLDialogElement>(null);
  const [maximized, setMaximized] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [routeName, setRouteName] = useState("page-1");
  const [exportStatus, setExportStatus] = useState<ExportStatus | null>(null);
  const [exporting, setExporting] = useState(false);
  // The instance folder chosen in the directory picker, reused for later exports.
  const [directory, setDirectory] = useState<DirectoryHandle | undefined>(undefined);
  // Known only in the browser: read after mounting so the server render matches the first client one.
  const [canWrite, setCanWrite] = useState(false);
  useEffect(() => setCanWrite(directoryPicker() !== undefined), []);

  // The editor is this instance's page.tsx, at /<panel>/<folder>, from app/<panel>/<folder>/.
  const route = usePathname();
  const instance: WhiteboardInstance = { route, folder: "app" + route, id: WHITEBOARD_ID };
  const target = destination(instance, routeName);
  const source = () => exportPage(board, { routeName, whiteboardRoute: route });

  const exportToProject = async () => {
    setExporting(true);
    const outcome = await saveToProject(instance, routeName, source(), { picker: directoryPicker(), directory });
    setExporting(false);
    if (outcome.ok) {
      setDirectory(outcome.directory);
      setExportStatus({ tone: "success", text: "Saved " + outcome.path + ". Open " + outcome.url + " to see it." });
      setRouteName(await nextFreeRouteName(outcome.directory));
    } else {
      setExportStatus({ tone: outcome.reason === "cancelled" ? "info" : "error", text: outcome.message });
    }
  };

  const download = () => {
    downloadTsx(source());
    setExportStatus({ tone: "info", text: "Downloaded page.tsx. Save it as " + target.path + " to open it at " + target.url + "." });
  };

  const selected = selection?.kind === "piece" ? board.placements.find((placement) => placement.key === selection.key) : undefined;
  const selectedPiece = selected ? pieceById(selected.pieceId) : undefined;

  const selectedKey = selected?.key;
  const removeSelected = useCallback(() => {
    if (!selectedKey) return;
    setBoard((current) => removePlacement(current, selectedKey));
    setSelection(null);
    setMessage(null);
  }, [selectedKey]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.addEventListener || maximized || view !== "desktop" || !selectedKey || drag) return;
    const onDelete = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Delete" || event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [role='textbox'], [role='combobox'], [role='listbox']"))) return;
      event.preventDefault();
      removeSelected();
    };
    window.addEventListener("keydown", onDelete);
    return () => window.removeEventListener("keydown", onDelete);
  }, [maximized, view, selectedKey, drag, removeSelected]);

  const pick = (piece: PieceDefinition, variantId: string) => {
    if (selection?.kind !== "cell") return;
    const result = placePiece(board, piece, selection.cell, variantId);
    if (!result.ok) {
      setMessage(result.reason);
      return;
    }
    setBoard(result.board);
    setSelection({ kind: "piece", key: result.placement.key });
    setMessage(null);
  };

  /** Applies a move or resize, or keeps the board and explains why not. */
  const commit = (key: string, rect: Rect) => {
    const placement = board.placements.find((candidate) => candidate.key === key);
    const piece = placement && pieceById(placement.pieceId);
    if (!placement || !piece) return;
    const result = placeAt(board, piece, key, rect);
    if (result.ok) {
      setBoard(result.board);
      setMessage(null);
    } else {
      setMessage(result.reason);
    }
  };

  const gesture: Gesture = {
    drag,
    start: (placement, mode, cell) => {
      setSelection({ kind: "piece", key: placement.key });
      setDrag({ key: placement.key, mode, grab: cell, rect: placement });
    },
    update: (placement, cell) => {
      if (!drag || drag.key !== placement.key) return;
      const rect =
        drag.mode === "move"
          ? movedTo(placement, {
              column: placement.column + cell.column - drag.grab.column,
              row: placement.row + cell.row - drag.grab.row,
            })
          : resizedTo(placement, cell);
      setDrag({ ...drag, rect });
    },
    end: (cancelled) => {
      if (drag && !cancelled) commit(drag.key, drag.rect);
      setDrag(null);
    },
  };

  const onPieceKey = (placement: Placement, event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setSelection({ kind: "piece", key: placement.key });
      return;
    }
    const step = ARROWS[event.key];
    if (!step) return;
    event.preventDefault();
    commit(
      placement.key,
      event.shiftKey
        ? { ...placement, columns: placement.columns + step.column, rows: placement.rows + step.row }
        : { ...placement, column: placement.column + step.column, row: placement.row + step.row },
    );
  };

  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Whiteboard</h1>
          <p className="text-sm text-muted-foreground">
            Click an empty cell to add a chart, card or block with sample data. Drag a piece by its grip or resize it from
            its corner; with a piece focused, arrow keys move it and Shift+arrow keys resize it. Press Delete to remove the selected piece. This route only exists in
            development.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="Preview">
          {(["desktop", "mobile"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={view === option}
              onClick={() => setView(option)}
              className={
                "rounded-md px-3 py-1 text-sm capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring " +
                (view === option ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")
              }
            >
              {option}
            </button>
          ))}
          <button
            type="button"
            aria-haspopup="dialog"
            className="rounded-md px-3 py-1 text-sm hover:bg-muted"
            onClick={() => {
              setMaximized(true);
              preview.current?.showModal();
            }}
          >
            Maximize
          </button>
        </div>
      </header>
      <dialog
        ref={preview}
        aria-label="Dashboard preview"
        onClose={() => setMaximized(false)}
        className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-auto overscroll-contain border-0 bg-background p-0 text-foreground"
      >
        <button
          type="button"
          onClick={() => preview.current?.close()}
          className="fixed bottom-4 right-4 z-50 rounded-lg border border-border bg-background px-3 py-2 text-sm shadow-md hover:bg-muted"
        >
          Back to editor
        </button>
        {maximized ? <PagePreview board={board} /> : null}
      </dialog>
      {message ? (
        <p role="alert" className="rounded-lg border border-destructive/40 px-3 py-2 text-sm text-destructive">
          {message}
        </p>
      ) : null}
      {view === "mobile" ? (
        <MobilePreview board={board} />
      ) : (
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          <Canvas
            board={board}
            selectedKey={selected?.key}
            selectedCell={selection?.kind === "cell" ? selection.cell : undefined}
            gesture={gesture}
            onSelectCell={(cell) => {
              setSelection({ kind: "cell", cell });
              setMessage(null);
            }}
            onSelectPiece={(key) => setSelection({ kind: "piece", key })}
            onPieceKey={onPieceKey}
          />
          <div
            key={selection?.kind ?? "idle"}
            role="region"
            aria-label="Whiteboard sidebar"
            className="flex max-h-[max(16rem,calc(100dvh-16rem))] w-full shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain pr-2 lg:sticky lg:top-6 lg:w-80"
          >
            <aside className="rounded-xl border border-border p-4">
              {selection?.kind === "cell" ? (
                <Picker
                  cell={selection.cell}
                  expandedPieceId={selection.expandedPieceId}
                  onExpand={(expandedPieceId) => setSelection({ ...selection, expandedPieceId })}
                  onPick={pick}
                  onCancel={() => setSelection(null)}
                />
              ) : selected && selectedPiece ? (
                <Inspector
                  placement={selected}
                  piece={selectedPiece}
                  onChange={(patch) => setBoard((current) => updatePlacement(current, selected.key, patch))}
                  onRemove={removeSelected}
                  onClose={() => setSelection(null)}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {board.placements.length === 0
                    ? "Click an empty cell to add the first piece."
                    : "Select a piece to edit it, or click an empty cell to add another."}
                </p>
              )}
            </aside>
            <ExportPanel
              routeName={routeName}
              path={target.path}
              problem={routeNameProblem(routeName)}
              hasPieces={board.placements.length > 0}
              canWrite={canWrite}
              busy={exporting}
              status={exportStatus}
              onRouteNameChange={(name) => {
                setRouteName(name);
                setExportStatus(null);
              }}
              onExport={exportToProject}
              onDownload={download}
            />
          </div>
        </div>
      )}
    </div>
  );
}

interface Gesture {
  drag: Drag | null;
  start: (placement: Placement, mode: Drag["mode"], cell: Cell) => void;
  update: (placement: Placement, cell: Cell) => void;
  end: (cancelled: boolean) => void;
}

interface CanvasProps {
  board: Board;
  selectedKey?: string;
  selectedCell?: Cell;
  gesture: Gesture;
  onSelectCell: (cell: Cell) => void;
  onSelectPiece: (key: string) => void;
  onPieceKey: (placement: Placement, event: KeyboardEvent<HTMLElement>) => void;
}

function Canvas({ board, selectedKey, selectedCell, gesture, onSelectCell, onSelectPiece, onPieceKey }: CanvasProps) {
  const drag = gesture.drag;
  const rows = Math.max(gridRows(board), drag ? withinGrid(drag.rect).row + drag.rect.rows + 1 : 0);
  const freeCells: Cell[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < GRID_COLUMNS; column++) {
      if (!placementAt(board, { column, row })) freeCells.push({ column, row });
    }
  }
  const dropFits = drag ? fits(board, drag.rect, drag.key) && dropRespectsMinimum(board, drag) : true;
  return (
    <div
      className="min-w-0 flex-1 rounded-xl border border-dashed border-border"
      style={{ ...gridStyle, gridTemplateRows: "repeat(" + rows + ", " + gridStyle.gridAutoRows + ")" }}
      data-whiteboard-grid=""
      aria-label="Whiteboard grid"
    >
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
        <PlacedPiece
          key={placement.key}
          placement={placement}
          selected={placement.key === selectedKey}
          dragging={drag?.key === placement.key}
          gesture={gesture}
          onSelect={() => onSelectPiece(placement.key)}
          onKey={(event) => onPieceKey(placement, event)}
        />
      ))}
      {drag ? (
        <div
          style={areaStyle(withinGrid(drag.rect))}
          className={
            "pointer-events-none z-20 rounded-xl border-2 border-dashed " +
            (dropFits ? "border-primary bg-primary/10" : "border-destructive bg-destructive/10")
          }
          role="status"
          aria-label={dropFits ? "Drop here" : insideGrid(drag.rect) ? "Overlaps another piece" : "Outside the grid"}
        />
      ) : null}
    </div>
  );
}

function dropRespectsMinimum(board: Board, drag: Drag): boolean {
  const placement = board.placements.find((candidate) => candidate.key === drag.key);
  const piece = placement && pieceById(placement.pieceId);
  if (!placement || !piece) return false;
  const min = minimumFor(piece, placement.variantId);
  return drag.rect.columns >= min.columns && drag.rect.rows >= min.rows;
}

/** The grid cell under a pointer event, measured on the grid element that contains its target. */
function pointerCell(event: PointerEvent<HTMLElement>): Cell | undefined {
  const grid = event.currentTarget.closest("[data-whiteboard-grid]");
  if (!grid) return undefined;
  return cellFromPoint(grid.getBoundingClientRect(), event.clientX, event.clientY);
}

interface PlacedPieceProps {
  placement: Placement;
  selected: boolean;
  dragging: boolean;
  gesture: Gesture;
  onSelect: () => void;
  onKey: (event: KeyboardEvent<HTMLElement>) => void;
}

function PlacedPiece({ placement, selected, dragging, gesture, onSelect, onKey }: PlacedPieceProps) {
  const piece = pieceById(placement.pieceId);
  if (!piece) return null;
  const Component = piece.component;
  const title = placement.fields.title ?? piece.title;
  const handle = (mode: Drag["mode"]) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const cell = pointerCell(event);
      if (!cell) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      gesture.start(placement, mode, cell);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const cell = pointerCell(event);
      if (cell) gesture.update(placement, cell);
    },
    onPointerUp: () => gesture.end(false),
    onPointerCancel: () => gesture.end(true),
  });
  return (
    <div
      role="button"
      tabIndex={0}
      style={areaStyle(placement)}
      className={
        "group relative z-10 min-h-0 overflow-hidden rounded-xl outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring " +
        (selected ? "ring-2 ring-primary " : "") +
        (dragging ? "opacity-60" : "")
      }
      aria-label={"Edit " + title}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={onKey}
    >
      <Component {...propsFor(piece, placement)} />
      <span
        {...handle("move")}
        className="absolute left-1.5 top-1.5 z-10 cursor-grab touch-none select-none rounded bg-background/80 px-1 text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
        aria-label={"Move " + title}
        title="Drag to move"
      >
        ⠿
      </span>
      <span
        {...handle("resize")}
        className="absolute bottom-1 right-1 z-10 size-3 cursor-se-resize touch-none rounded-sm border-b-2 border-r-2 border-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
        aria-label={"Resize " + title}
        title="Drag to resize"
      />
    </div>
  );
}

/** Match the exported page without mounting any editor controls inside the grid. */
function PagePreview({ board }: { board: Board }) {
  return (
    <div className="flex-col max-lg:!flex" style={{ ...gridStyle, padding: 24 }} aria-label="Dashboard layout">
      {readingOrder(board.placements).map((placement) => {
        const piece = pieceById(placement.pieceId);
        if (!piece) return null;
        const Component = piece.component;
        return (
          <section key={placement.key} className="min-h-0 overflow-hidden" style={{ ...areaStyle(placement), height: pieceHeight(placement.rows) }}>
            <Component {...propsFor(piece, placement)} />
          </section>
        );
      })}
    </div>
  );
}

/** The same layout on a narrow screen: one column, in reading order, each piece at its desktop height. */
function MobilePreview({ board }: { board: Board }) {
  const placements = readingOrder(board.placements);
  return (
    <div className="mx-auto w-full max-w-sm rounded-[2rem] border border-border p-3" aria-label="Mobile preview">
      {placements.length === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground">Add pieces in Desktop to preview them here.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {placements.map((placement) => {
            const piece = pieceById(placement.pieceId);
            if (!piece) return null;
            const Component = piece.component;
            return (
              <div key={placement.key} className="min-h-0 overflow-hidden" style={{ height: pieceHeight(placement.rows) }}>
                <Component {...propsFor(piece, placement)} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
`, { client: true });

export default writeWhiteboardEditor;
