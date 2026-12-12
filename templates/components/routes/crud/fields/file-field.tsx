import { code, imp } from "ts-poet";

const useState = imp("useState@react");
const FolderOpen = imp("FolderOpen@lucide-react");
const Link2 = imp("Link2@lucide-react");
const Plus = imp("Plus@lucide-react");
const X = imp("X@lucide-react");
const Button = imp("Button@@/components/ui/button");
const Input = imp("Input@@/components/ui/input");
const FileFieldMapping = imp("t:FileFieldMapping@@/lib/crud/field-mappings");
const FieldIssue = imp("t:FieldIssue@@/lib/crud/field-values");
const externalUrlProblem = imp("externalUrlProblem@@/lib/crud/field-values");
const isExternalUrl = imp("isExternalUrl@@/lib/crud/field-values");
const referenceName = imp("referenceName@@/lib/crud/field-values");
const FilePickerDialog = imp("FilePickerDialog@@/components/routes/crud/fields/file-picker-dialog");

// A mapped file field in the record forms: the selected references (one, or an ordered list), a
// "Choose" button opening the Drive picker, and, where the mapping allows it, an external URL input.
// Applying the picker changes only the form's draft; the record is written by the form's own save.
export const writeFileField = () => code`
export interface FileFieldProps {
  label: string;
  required?: boolean;
  mapping: ${FileFieldMapping};
  /** The selected references, in order (at most one for a single field). */
  value: string[];
  onChange: (references: string[]) => void;
  /** Problems the server reported for this field, as a whole or per item. */
  issues?: ${FieldIssue}[];
  /** Renders one selected reference; a filename by default. */
  renderItem?: (reference: string) => React.ReactNode;
  /** Passed to the picker, e.g. to upload into the folder being browsed. */
  renderFolderExtra?: (folder: string, addToDraft: (references: string[]) => void) => React.ReactNode;
}

export function FileField({ label, required, mapping, value, onChange, issues = [], renderItem, renderFolderExtra }: FileFieldProps) {
  const [picking, setPicking] = ${useState}(false);
  const [url, setUrl] = ${useState}("");
  const [urlError, setUrlError] = ${useState}<string | null>(null);

  const full = mapping.multiple ? mapping.maxItems !== null && value.length >= mapping.maxItems : false;
  const fieldIssues = issues.filter((issue) => issue.index === undefined);
  const itemIssues = (index: number) => issues.filter((issue) => issue.index === index);

  const addUrl = () => {
    const entered = url.trim();
    if (!entered) return;
    const problem = ${isExternalUrl}(entered) ? ${externalUrlProblem}(entered) : "must start with http:// or https://";
    if (problem) {
      setUrlError(\`The URL \${problem}\`);
      return;
    }
    if (value.includes(entered)) {
      setUrlError("This URL is already selected");
      return;
    }
    onChange(mapping.multiple ? [...value, entered] : [entered]);
    setUrl("");
    setUrlError(null);
  };

  return (
    <div className="space-y-2">
      <label className="block text-xs font-mono text-muted-foreground">
        {label}
        {required && <span className="text-rose-custom ml-1">*</span>}
        {mapping.multiple && mapping.maxItems !== null && (
          <span className="text-muted-foreground/60 ml-1">
            ({value.length}/{mapping.maxItems})
          </span>
        )}
      </label>

      {value.length > 0 ? (
        <ol className="space-y-1">
          {value.map((reference, index) => (
            <li key={reference} className="rounded border border-border/50 px-2 py-1.5">
              <div className="flex items-center gap-2 text-xs">
                {!renderItem && ${isExternalUrl}(reference) && <${Link2} className="w-3.5 h-3.5 shrink-0 text-muted-foreground" aria-label="External URL" />}
                <div className="flex-1 min-w-0">
                  {renderItem ? renderItem(reference) : (
                    <span className="block truncate font-mono" title={reference}>
                      {${referenceName}(reference)}
                    </span>
                  )}
                </div>
                <${Button}
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => onChange(value.filter((_, i) => i !== index))}
                  aria-label={\`Remove \${${referenceName}(reference)}\`}
                >
                  <${X} className="w-3 h-3" />
                </${Button}>
              </div>
              {itemIssues(index).map((issue) => (
                <p key={issue.message} className="text-xs text-rose-custom mt-1">
                  {issue.message}
                </p>
              ))}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-xs text-muted-foreground">No {mapping.multiple ? "files" : "file"} selected</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <${Button} type="button" variant="outline" size="sm" onClick={() => setPicking(true)}>
          <${FolderOpen} className="w-3.5 h-3.5" />
          {mapping.multiple ? "Choose files" : value.length ? "Change file" : "Choose file"}
        </${Button}>
        {value.length > 0 && (
          <${Button} type="button" variant="ghost" size="sm" onClick={() => onChange([])}>
            Clear
          </${Button}>
        )}
      </div>

      {mapping.allowExternalUrls && !full && (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <${Input}
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
                setUrlError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addUrl();
                }
              }}
              placeholder="or paste an https:// URL"
              className="font-mono h-8 text-xs"
              aria-label={\`External URL for \${label}\`}
            />
            <${Button} type="button" variant="ghost" size="icon-sm" onClick={addUrl} aria-label="Add URL">
              <${Plus} className="w-3.5 h-3.5" />
            </${Button}>
          </div>
          {urlError && <p className="text-xs text-rose-custom">{urlError}</p>}
        </div>
      )}

      {fieldIssues.map((issue) => (
        <p key={issue.message} className="text-xs text-rose-custom">
          {issue.message}
        </p>
      ))}

      {picking && (
        <${FilePickerDialog}
          label={label}
          mapping={mapping}
          value={value}
          onApply={(references) => {
            onChange(references);
            setPicking(false);
          }}
          onCancel={() => setPicking(false)}
          renderFolderExtra={renderFolderExtra}
        />
      )}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeFileField;
