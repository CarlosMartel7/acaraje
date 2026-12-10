import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react");
const useId = imp("useId@react");
const useState = imp("useState@react");
const createPortal = imp("createPortal@react-dom");
const ArrowDown = imp("ArrowDown@lucide-react");
const ArrowUp = imp("ArrowUp@lucide-react");
const ChevronRight = imp("ChevronRight@lucide-react");
const FileIcon = imp("File@lucide-react");
const Folder = imp("Folder@lucide-react");
const Loader2 = imp("Loader2@lucide-react");
const X = imp("X@lucide-react");
const Button = imp("Button@@/components/ui/button");
const Card = imp("Card@@/components/ui/card");
const cn = imp("cn@@/lib/utils");
const useDriveContents = imp("useDriveContents@@/query/hooks/use-drive");
const FileFieldMapping = imp("t:FileFieldMapping@@/lib/crud/field-mappings");
const acceptsMimeType = imp("acceptsMimeType@@/lib/crud/field-values");
const guessMimeType = imp("guessMimeType@@/lib/crud/field-values");
const referenceName = imp("referenceName@@/lib/crud/field-values");

// The reusable Drive file picker: browse folders and pick files into a draft selection, reorder or
// remove items (multiple fields), then Apply it to the caller. Cancel, Escape or closing keeps the
// caller's value. It only reads storage; a storage failure is shown inside the dialog.
export const writeFilePickerDialog = () => code`
/** Mounted only while open, so Drive is read only when the admin opens the picker. */
export interface FilePickerDialogProps {
  /** The field's name, for the title. */
  label: string;
  mapping: ${FileFieldMapping};
  /** The selection when the dialog opened: the starting draft. */
  value: string[];
  onApply: (references: string[]) => void;
  onCancel: () => void;
  /** Rendered under the folder listing, e.g. an upload area for the current folder. Receives the
   *  folder being browsed and a way to add references to the draft. */
  renderFolderExtra?: (folder: string, addToDraft: (references: string[]) => void) => React.ReactNode;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return \`\${bytes} B\`;
  if (bytes < 1024 * 1024) return \`\${Math.ceil(bytes / 1024)} KB\`;
  return \`\${(bytes / (1024 * 1024)).toFixed(1).replace(/\\.0$/, "")} MB\`;
}

/** Why a listed file can't be picked for this field, or null when it can. The type is only a hint
 *  from the file's extension; the server checks the stored type when the record is saved. */
export function pickProblem(mapping: ${FileFieldMapping}, file: { name: string; size: number }): string | null {
  if (mapping.maxSizeBytes !== null && file.size > mapping.maxSizeBytes) return \`Larger than \${formatBytes(mapping.maxSizeBytes)}\`;
  const guessed = ${guessMimeType}(file.name);
  if (guessed && !${acceptsMimeType}(mapping.acceptedMimeTypes, guessed)) return "Not an accepted type";
  return null;
}

/** The folder path segments of a prefix ("a/b/" -> ["a", "b"]), for the breadcrumbs. */
function segments(prefix: string): string[] {
  return prefix.split("/").filter(Boolean);
}

export function FilePickerDialog({ label, mapping, value, onApply, onCancel, renderFolderExtra }: FilePickerDialogProps) {
  const [mounted, setMounted] = ${useState}(false);
  const [folder, setFolder] = ${useState}("");
  const [draft, setDraft] = ${useState}<string[]>(value);
  const titleId = ${useId}();
  ${useEffect}(() => setMounted(true), []);

  ${useEffect}(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  const contents = ${useDriveContents}(folder);

  if (!mounted) return null;

  const full = mapping.multiple && mapping.maxItems !== null && draft.length >= mapping.maxItems;
  const toggle = (key: string) => {
    if (!mapping.multiple) {
      setDraft((current) => (current[0] === key ? [] : [key]));
      return;
    }
    setDraft((current) => (current.includes(key) ? current.filter((item) => item !== key) : full ? current : [...current, key]));
  };
  const addToDraft = (references: string[]) =>
    setDraft((current) => {
      if (!mapping.multiple) return references.length ? [references[references.length - 1]] : current;
      const next = [...current, ...references.filter((reference) => !current.includes(reference))];
      return mapping.maxItems === null ? next : next.slice(0, mapping.maxItems);
    });
  const move = (index: number, offset: number) =>
    setDraft((current) => {
      const target = index + offset;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  const remove = (index: number) => setDraft((current) => current.filter((_, i) => i !== index));

  const path = segments(folder);

  return ${createPortal}(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <${Card} className="p-5 max-w-3xl w-full mx-4 shadow-2xl bg-background space-y-4 max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between gap-3">
          <p id={titleId} className="font-semibold text-sm">
            Choose {mapping.multiple ? "files" : "a file"} for <span className="font-mono text-primary">{label}</span>
          </p>
          <${Button} type="button" variant="ghost" size="icon-sm" onClick={onCancel} aria-label="Close">
            <${X} className="w-4 h-4" />
          </${Button}>
        </div>

        <nav className="flex flex-wrap items-center gap-1 text-xs font-mono text-muted-foreground" aria-label="Folder">
          <button type="button" className="hover:text-primary" onClick={() => setFolder("")}>
            Drive
          </button>
          {path.map((segment, index) => (
            <span key={index} className="flex items-center gap-1">
              <${ChevronRight} className="w-3 h-3" />
              <button type="button" className="hover:text-primary" onClick={() => setFolder(path.slice(0, index + 1).join("/") + "/")}>
                {segment}
              </button>
            </span>
          ))}
        </nav>

        <div className="grid grid-cols-1 md:grid-cols-[1fr_16rem] gap-4 min-h-0 flex-1">
          <div className="border border-border/50 rounded overflow-y-auto min-h-[12rem]">
            {contents.isLoading ? (
              <div className="flex items-center justify-center py-10 text-xs text-muted-foreground gap-2">
                <${Loader2} className="w-3.5 h-3.5 animate-spin" /> Loading…
              </div>
            ) : contents.isError ? (
              <div role="alert" className="p-4 text-xs text-rose-custom space-y-2">
                <p>Drive couldn't be read: {(contents.error as { message?: string } | null)?.message ?? "storage is unavailable"}.</p>
                <p className="text-muted-foreground">The rest of the form is unaffected. Try again, or close this dialog.</p>
                <${Button} type="button" variant="outline" size="sm" onClick={() => contents.refetch()}>
                  Try again
                </${Button}>
              </div>
            ) : (
              <ul className="divide-y divide-border/40 text-sm">
                {(contents.data?.folders ?? []).map((entry) => (
                  <li key={entry.id}>
                    <button type="button" onClick={() => setFolder(entry.id)} className="w-full flex items-center gap-2 px-3 py-2 hover:bg-secondary/60 text-left">
                      <${Folder} className="w-4 h-4 text-amber-400" />
                      <span className="truncate">{entry.name}</span>
                    </button>
                  </li>
                ))}
                {(contents.data?.files ?? []).map((file) => {
                  const problem = pickProblem(mapping, file);
                  const selected = draft.includes(file.key);
                  const blocked = !selected && (problem !== null || (mapping.multiple && full));
                  return (
                    <li key={file.key}>
                      <button
                        type="button"
                        disabled={blocked}
                        aria-pressed={selected}
                        onClick={() => toggle(file.key)}
                        title={problem ?? (blocked ? \`At most \${mapping.maxItems} files\` : undefined)}
                        className={${cn}(
                          "w-full flex items-center gap-2 px-3 py-2 text-left",
                          selected ? "bg-primary/10 text-primary" : "hover:bg-secondary/60",
                          blocked && "opacity-50 cursor-not-allowed hover:bg-transparent",
                        )}
                      >
                        <${FileIcon} className="w-4 h-4 shrink-0" />
                        <span className="truncate flex-1">{file.name}</span>
                        <span className="text-xs text-muted-foreground font-mono shrink-0">{problem ?? formatBytes(file.size)}</span>
                      </button>
                    </li>
                  );
                })}
                {(contents.data?.folders.length ?? 0) + (contents.data?.files.length ?? 0) === 0 && (
                  <li className="px-3 py-8 text-center text-xs text-muted-foreground">This folder is empty</li>
                )}
              </ul>
            )}
            {renderFolderExtra?.(folder, addToDraft)}
          </div>

          <div className="border border-border/50 rounded p-3 space-y-2 overflow-y-auto">
            <p className="text-xs font-mono text-muted-foreground">
              Selection{mapping.multiple && mapping.maxItems !== null ? \` (\${draft.length}/\${mapping.maxItems})\` : ""}
            </p>
            {draft.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing selected</p>
            ) : (
              <ol className="space-y-1">
                {draft.map((reference, index) => (
                  <li key={reference} className="flex items-center gap-1 text-xs">
                    <span className="truncate flex-1 font-mono" title={reference}>
                      {${referenceName}(reference)}
                    </span>
                    {mapping.multiple && (
                      <>
                        <${Button} type="button" variant="ghost" size="icon-sm" disabled={index === 0} onClick={() => move(index, -1)} aria-label={\`Move \${${referenceName}(reference)} up\`}>
                          <${ArrowUp} className="w-3 h-3" />
                        </${Button}>
                        <${Button} type="button" variant="ghost" size="icon-sm" disabled={index === draft.length - 1} onClick={() => move(index, 1)} aria-label={\`Move \${${referenceName}(reference)} down\`}>
                          <${ArrowDown} className="w-3 h-3" />
                        </${Button}>
                      </>
                    )}
                    <${Button} type="button" variant="ghost" size="icon-sm" onClick={() => remove(index)} aria-label={\`Remove \${${referenceName}(reference)}\`}>
                      <${X} className="w-3 h-3" />
                    </${Button}>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>

        <div className="flex gap-3 justify-end pt-2 border-t border-border/50">
          <${Button} type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </${Button}>
          <${Button} type="button" onClick={() => onApply(draft)}>
            Apply
          </${Button}>
        </div>
      </${Card}>
    </div>,
    document.body,
  );
}
`.toString({ prefix: '"use client";' });

export default writeFilePickerDialog;
