import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react")
const useId = imp("useId@react")
const useState = imp("useState@react")
const ReactNode = imp("t:ReactNode@react")
const createPortal = imp("createPortal@react-dom")
const AlertTriangle = imp("AlertTriangle@lucide-react")
const Loader2 = imp("Loader2@lucide-react")
const Button = imp("Button@@/components/ui/button")
const Card = imp("Card@@/components/ui/card")

// A modal that asks before a destructive or irreversible action (deleting folders, replacing a
// file). Escape and Cancel close it unless the action is running.
export const writeConfirmDialog = () => code`
export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ${ReactNode};
  confirmLabel: string;
  /** "destructive" styles the confirm button for deletions. */
  tone?: "default" | "destructive";
  /** Shows a spinner and disables both buttons while the confirmed action runs. */
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ open, title, description, confirmLabel, tone = "default", busy = false, onConfirm, onCancel }: ConfirmDialogProps) {
  const [mounted, setMounted] = ${useState}(false);
  const titleId = ${useId}();
  ${useEffect}(() => setMounted(true), []);

  ${useEffect}(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onCancel]);

  if (!open || !mounted) return null;

  return ${createPortal}(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
      <${Card} className="p-6 max-w-md w-full mx-4 shadow-2xl bg-background space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 flex-shrink-0 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
            <${AlertTriangle} className="w-4 h-4 text-amber-500" />
          </div>
          <div className="space-y-1">
            <p id={titleId} className="font-semibold text-sm">{title}</p>
            <div className="text-xs text-muted-foreground">{description}</div>
          </div>
        </div>
        <div className="flex gap-3">
          <${Button} variant={tone === "destructive" ? "destructive" : "default"} onClick={onConfirm} disabled={busy} className="flex-1">
            {busy && <${Loader2} className="w-3.5 h-3.5 animate-spin" />}
            {confirmLabel}
          </${Button}>
          <${Button} variant="ghost" onClick={onCancel} disabled={busy} className="flex-1">
            Cancel
          </${Button}>
        </div>
      </${Card}>
    </div>,
    document.body,
  );
}
`.toString({ prefix: '"use client";' });

export default writeConfirmDialog;
