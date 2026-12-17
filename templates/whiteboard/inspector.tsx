import { registrySource } from "../registry/source";

// Edits the selected piece: variant, visible text, and the private note.
export const writeWhiteboardInspector = registrySource(`
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fieldsFor, minimumFor, minimumSize, type Placement } from "./board";
import type { PieceDefinition } from "./pieces";

export interface InspectorProps {
  placement: Placement;
  piece: PieceDefinition;
  onChange: (patch: Partial<Pick<Placement, "variantId" | "fields" | "note">>) => void;
  onRemove: () => void;
  onClose: () => void;
}

const textAreaClass =
  "min-h-20 w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function Inspector({ placement, piece, onChange, onRemove, onClose }: InspectorProps) {
  const id = (name: string) => "whiteboard-" + placement.key + "-" + name;
  return (
    <section className="flex flex-col gap-4" aria-label={"Edit " + piece.title}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{piece.title}</h2>
          <p className="text-xs text-muted-foreground">
            Install with <code>npx acaraje component add {piece.id}</code>
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Done
        </Button>
      </div>

      {piece.variants.length > 1 ? (
        <div className="space-y-1.5">
          <label htmlFor={id("variant")} className="text-xs font-medium">
            Variant
          </label>
          <Select value={placement.variantId} onValueChange={(variantId: string) => onChange({ variantId, fields: fieldsFor(piece, variantId, placement) })}>
            <SelectTrigger id={id("variant")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {piece.variants.map((variant) => {
                const min = minimumFor(piece, variant.id);
                const tooSmall = placement.columns < min.columns || placement.rows < min.rows;
                return (
                  <SelectItem key={variant.id} value={variant.id} disabled={tooSmall}>
                    {variant.label}{tooSmall ? " · Needs " + minimumSize(piece, variant.id, " × ") : ""}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {piece.fields.map((field) => (
        <div key={field.prop} className="space-y-1.5">
          <label htmlFor={id(field.prop)} className="text-xs font-medium">
            {field.label}
          </label>
          {field.multiline ? (
            <textarea
              id={id(field.prop)}
              className={textAreaClass}
              value={placement.fields[field.prop] ?? ""}
              onChange={(event) => onChange({ fields: { ...placement.fields, [field.prop]: event.target.value } })}
            />
          ) : (
            <Input
              id={id(field.prop)}
              value={placement.fields[field.prop] ?? ""}
              onChange={(event: { target: { value: string } }) =>
                onChange({ fields: { ...placement.fields, [field.prop]: event.target.value } })
              }
            />
          )}
        </div>
      ))}

      <div className="space-y-1.5">
        <label htmlFor={id("note")} className="text-xs font-medium">
          Agent note
        </label>
        <textarea
          id={id("note")}
          className={textAreaClass}
          placeholder="What this piece should show with real data"
          value={placement.note}
          onChange={(event) => onChange({ note: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">Exported as a comment next to the piece. It never appears on the page.</p>
      </div>

      <Button variant="destructive" size="sm" onClick={onRemove}>
        Remove piece
      </Button>
    </section>
  );
}
`, { client: true });

export default writeWhiteboardInspector;
