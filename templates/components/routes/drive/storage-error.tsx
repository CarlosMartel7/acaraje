import { code, imp } from "ts-poet";

const AlertTriangle = imp("AlertTriangle@lucide-react")
const RotateCw = imp("RotateCw@lucide-react")
const Card = imp("Card@@/components/ui/card")
const Button = imp("Button@@/components/ui/button")

/**
 * components/routes/drive/storage-error.tsx: what Drive shows when the storage backend can't be
 * read. The message is the route's own (lib/storage/errors.ts), written for the admin: it names
 * the fix, such as starting the local emulator or setting a missing credential.
 */
export const writeDriveStorageError = () => code`
interface DriveStorageErrorProps {
  error: unknown;
  onRetry: () => void;
  retrying?: boolean;
}

function storageErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : (error as { message?: unknown } | null)?.message;
  return typeof message === "string" && message.trim() ? message : "The storage backend didn't answer.";
}

export function DriveStorageError({ error, onRetry, retrying = false }: DriveStorageErrorProps) {
  return (
    <${Card} role="alert" className="border-destructive/40 p-[18px]">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-destructive/15 text-red-400">
          <${AlertTriangle} className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-sm font-semibold">Can't read the storage backend</h2>
          <p className="break-words text-xs text-muted-foreground">{storageErrorMessage(error)}</p>
          <p className="text-[11px] text-muted-foreground">Fix it, then try again. The server log has the details.</p>
        </div>
        <${Button} type="button" variant="outline" size="sm" className="flex-shrink-0" onClick={onRetry} disabled={retrying}>
          <${RotateCw} className={retrying ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
          Try again
        </${Button}>
      </div>
    </${Card}>
  );
}
`.toString({ prefix: '"use client";' });

export default writeDriveStorageError;
