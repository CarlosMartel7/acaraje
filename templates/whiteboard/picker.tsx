import { registrySource } from "../registry/source";

// The piece picker: the catalog's pieces by family, each previewed live with its sample data.
export const writeWhiteboardPicker = registrySource(`
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Cell } from "./board";
import { fieldsFor, minimumSize, propsFor } from "./board";
import { pieceHeight } from "./geometry";
import { PIECES, type PieceDefinition, type PieceFamily } from "./pieces";

const FAMILIES: { id: PieceFamily; label: string }[] = [
  { id: "charts", label: "Charts" },
  { id: "cards", label: "Cards" },
  { id: "blocks", label: "Blocks" },
];

export interface PickerProps {
  cell: Cell;
  expandedPieceId?: string;
  onExpand: (pieceId?: string) => void;
  onPick: (piece: PieceDefinition, variantId: string) => void;
  onCancel: () => void;
}

export function Picker({ cell, expandedPieceId, onExpand, onPick, onCancel }: PickerProps) {
  return (
    <section className="flex min-h-0 flex-col gap-4" aria-label="Add a piece">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Add a piece</h2>
          <p className="text-xs text-muted-foreground">
            At column {cell.column + 1}, row {cell.row + 1}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <Tabs defaultValue="charts" className="flex min-h-0 flex-col gap-3">
        <TabsList>
          {FAMILIES.map((family) => (
            <TabsTrigger key={family.id} value={family.id}>
              {family.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {FAMILIES.map((family) => {
          const pieces = PIECES.filter((piece) => piece.family === family.id);
          return (
            <TabsContent key={family.id} value={family.id} className="mt-0 space-y-3">
              {pieces.length === 0 ? (
                <p className="text-sm text-muted-foreground">No {family.label.toLowerCase()} in this catalog version yet.</p>
              ) : (
                pieces.map((piece) => (
                  <PickerItem
                    key={piece.id}
                    piece={piece}
                    expanded={expandedPieceId === piece.id}
                    onExpand={onExpand}
                    onPick={onPick}
                  />
                ))
              )}
            </TabsContent>
          );
        })}
      </Tabs>
    </section>
  );
}

interface PickerItemProps extends Pick<PickerProps, "onExpand" | "onPick"> {
  piece: PieceDefinition;
  expanded: boolean;
}

function PickerItem({ piece, expanded, onExpand, onPick }: PickerItemProps) {
  const Component = piece.component;
  const variants = expanded ? piece.variants : piece.variants.slice(0, 1);
  const listId = "whiteboard-variants-" + piece.id;
  // Keep the chart and its legend visible even in the narrow sidebar.
  const scale = Math.min(1, 2 / piece.size.columns);
  const height = pieceHeight(piece.size.rows);
  return (
    <div className="rounded-xl border border-border p-2">
      <div className="flex items-center justify-between gap-2 px-1 pb-2">
        <span className="text-sm font-medium">{piece.title}</span>
        {piece.variants.length > 1 ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-label={piece.title + " variants"}
            onClick={() => onExpand(expanded ? undefined : piece.id)}
            className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-medium hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
          >
            {piece.variants.length} variants <span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
          </button>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">1 variant</span>
        )}
      </div>
      <div id={listId} className="space-y-3">
        {variants.map((variant) => (
          <div key={variant.id} className="relative">
            <div className="pointer-events-none overflow-hidden rounded-lg" style={{ height: height * scale }} aria-hidden="true" inert>
              <div style={{ width: 100 / scale + "%", height, transform: "scale(" + scale + ")", transformOrigin: "top left" }}>
                <Component {...propsFor(piece, { variantId: variant.id, fields: fieldsFor(piece, variant.id) })} />
              </div>
            </div>
            {expanded ? (
              <div className="px-1 py-1.5 text-xs">
                <span className="flex justify-between font-medium">{variant.label}<span aria-hidden="true">+</span></span>
                <span className="text-muted-foreground">Minimum: {minimumSize(piece, variant.id, " × ")}</span>
              </div>
            ) : null}
            <button
              type="button"
              aria-label={"Add " + piece.title + (expanded ? " — " + variant.label : "")}
              onClick={() => onPick(piece, variant.id)}
              className="absolute inset-0 rounded-lg hover:ring-1 hover:ring-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        ))}
      </div>
      {!expanded ? (
        <span className="block px-1 pt-2 text-xs text-muted-foreground">
          Minimum: {minimumSize(piece, variants[0].id, " × ")}
        </span>
      ) : null}
    </div>
  );
}
`, { client: true });

export default writeWhiteboardPicker;
