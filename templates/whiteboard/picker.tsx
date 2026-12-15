import { registrySource } from "../registry/source";

// The piece picker: the catalog's pieces by family, each previewed live with its sample data.
export const writeWhiteboardPicker = registrySource(`
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Cell } from "./board";
import { propsFor } from "./board";
import { PIECES, type PieceDefinition, type PieceFamily } from "./pieces";

const FAMILIES: { id: PieceFamily; label: string }[] = [
  { id: "charts", label: "Charts" },
  { id: "cards", label: "Cards" },
  { id: "blocks", label: "Blocks" },
];

export interface PickerProps {
  cell: Cell;
  onPick: (piece: PieceDefinition) => void;
  onCancel: () => void;
}

export function Picker({ cell, onPick, onCancel }: PickerProps) {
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
                pieces.map((piece) => <PickerItem key={piece.id} piece={piece} onPick={onPick} />)
              )}
            </TabsContent>
          );
        })}
      </Tabs>
    </section>
  );
}

function PickerItem({ piece, onPick }: { piece: PieceDefinition; onPick: (piece: PieceDefinition) => void }) {
  const Component = piece.component;
  const props = propsFor(piece, { variantId: piece.variants[0].id, fields: piece.defaults });
  return (
    <button
      type="button"
      onClick={() => onPick(piece)}
      className="block w-full rounded-xl border border-border p-2 text-left transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex items-baseline justify-between gap-2 px-1 pb-2">
        <span className="text-sm font-medium">{piece.title}</span>
        <span className="text-xs text-muted-foreground">
          {piece.variants.length === 1 ? "1 variant" : piece.variants.length + " variants"}
        </span>
      </span>
      <span className="pointer-events-none block h-44 overflow-hidden" aria-hidden="true" inert>
        <Component {...props} />
      </span>
    </button>
  );
}
`, { client: true });

export default writeWhiteboardPicker;
