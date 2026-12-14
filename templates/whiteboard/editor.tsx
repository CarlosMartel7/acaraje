import { registrySource } from "../registry/source";

// The Whiteboard editor shell: the page frame and the empty eight-column grid pieces are placed on.
export const writeWhiteboardEditor = registrySource(`
import { GRID_COLUMNS, PIECES } from "./pieces";

export function WhiteboardEditor() {
  return (
    <div className="flex flex-col gap-6 p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Whiteboard</h1>
        <p className="text-sm text-muted-foreground">
          Compose a dashboard from {PIECES.length} catalog pieces with sample data, then export it as one page.
          This route only exists in development.
        </p>
      </header>
      <div
        className="grid min-h-96 gap-4 rounded-xl border border-dashed border-border p-4"
        style={{ gridTemplateColumns: "repeat(" + GRID_COLUMNS + ", minmax(0, 1fr))" }}
        aria-label="Whiteboard grid"
      />
    </div>
  );
}
`, { client: true });

export default writeWhiteboardEditor;
