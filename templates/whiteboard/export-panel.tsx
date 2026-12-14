import { registrySource } from "../registry/source";

// The Export section of the Whiteboard: the page's route name, Export to Project and Download TSX.
// It holds no state; the editor runs the export and passes the outcome back.
export const writeWhiteboardExportPanel = registrySource(`
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface ExportStatus {
  tone: "success" | "info" | "error";
  text: string;
}

export interface ExportPanelProps {
  routeName: string;
  /** Where the page will be written, e.g. app/school-admin/whiteboard/page-1/page.tsx. */
  path: string;
  /** Why the route name can't be used, if it can't. */
  problem?: string;
  /** False when the board is empty. */
  hasPieces: boolean;
  /** False when the browser has no directory picker: only Download TSX works. */
  canWrite: boolean;
  busy: boolean;
  status: ExportStatus | null;
  onRouteNameChange: (routeName: string) => void;
  onExport: () => void;
  onDownload: () => void;
}

const TONE = {
  success: "border-border text-foreground",
  info: "border-border text-muted-foreground",
  error: "border-destructive/40 text-destructive",
};

export function ExportPanel(props: ExportPanelProps) {
  const disabled = !props.hasPieces || !!props.problem || props.busy;
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border p-4" aria-label="Export">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold">Export</h2>
        <p className="text-xs text-muted-foreground">
          Saves this layout as one editable page next to the Whiteboard. An existing page is never replaced.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="whiteboard-route-name" className="text-sm font-medium">
          Page name
        </label>
        <Input
          id="whiteboard-route-name"
          value={props.routeName}
          aria-invalid={!!props.problem}
          aria-describedby="whiteboard-route-path"
          onChange={(event) => props.onRouteNameChange(event.target.value)}
        />
        <p id="whiteboard-route-path" className={"text-xs " + (props.problem ? "text-destructive" : "text-muted-foreground")}>
          {props.problem ?? props.path}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={disabled || !props.canWrite}
          title={props.canWrite ? undefined : "This browser can't write to project folders; use Download TSX."}
          onClick={props.onExport}
        >
          Export to Project
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={props.onDownload}>
          Download TSX
        </Button>
      </div>
      {!props.hasPieces ? <p className="text-xs text-muted-foreground">Add a piece to export the layout.</p> : null}
      {props.status ? (
        <p role={props.status.tone === "error" ? "alert" : "status"} className={"rounded-lg border px-3 py-2 text-sm " + TONE[props.status.tone]}>
          {props.status.text}
        </p>
      ) : null}
    </section>
  );
}
`, { client: true });

export default writeWhiteboardExportPanel;
