import { code, imp } from "ts-poet";

const useRef = imp("useRef@react");
const useState = imp("useState@react");
const AlertCircle = imp("AlertCircle@lucide-react");
const CheckCircle2 = imp("CheckCircle2@lucide-react");
const Loader2 = imp("Loader2@lucide-react");
const RotateCw = imp("RotateCw@lucide-react");
const Upload = imp("Upload@lucide-react");
const X = imp("X@lucide-react");
const Button = imp("Button@@/components/ui/button");
const Input = imp("Input@@/components/ui/input");
const cn = imp("cn@@/lib/utils");
const notify = imp("notify@@/lib/notify");
const ToastOutcome = imp("t:ToastOutcome@@/lib/notify");
const useDriveUpload = imp("useDriveUpload@@/query/hooks/use-drive");
const useStorageConfig = imp("useStorageConfig@@/query/hooks/use-drive");
const FileFieldMapping = imp("t:FileFieldMapping@@/lib/crud/field-mappings");
const acceptsMimeType = imp("acceptsMimeType@@/lib/crud/field-values");
const sizeOverLimit = imp("sizeOverLimit@@/lib/crud/field-values");

// Uploading from the file picker into the folder being browsed. Every upload is written to storage
// at once (it stays in Drive even if the record is never saved) and each successful file joins the
// picker's draft. A taken path is never overwritten here: the admin uses the existing file or picks
// another name; replacing a file stays a Drive action. One toast reports each batch.
export const writePickerUpload = () => code`
type Status = "pending" | "uploading" | "success" | "error" | "conflict";

interface PickerUploadItem {
  id: string;
  file: File;
  name: string;
  status: Status;
  error?: string;
  /** The file already at the upload's path, when there is one. */
  existing?: Storage.FileConflict;
}

export interface PickerUploadProps {
  /** The folder being browsed: uploads go there. */
  folder: string;
  /** "Model.field", so the server applies the field's type and size limits to the upload too. */
  field: string;
  mapping: ${FileFieldMapping};
  /** Adds stored paths to the picker's draft selection. */
  addToDraft: (references: string[]) => void;
}

const countFiles = (n: number) => \`\${n.toLocaleString()} \${n === 1 ? "file" : "files"}\`;

/** Why a file can't be uploaded into this field, before sending it; null when it can. */
export function uploadProblem(mapping: ${FileFieldMapping}, file: File, uploadLimit: number | null): string | null {
  if (!${acceptsMimeType}(mapping.acceptedMimeTypes, file.type || "application/octet-stream")) {
    return \`\${file.type || "This type"} isn't accepted here (\${mapping.acceptedMimeTypes!.join(", ")})\`;
  }
  if (mapping.maxSizeBytes !== null && file.size > mapping.maxSizeBytes) return \`Larger than \${${sizeOverLimit}(file.size, mapping.maxSizeBytes)[1]}\`;
  if (uploadLimit !== null && file.size > uploadLimit) return \`Larger than the \${${sizeOverLimit}(file.size, uploadLimit)[1]} upload limit\`;
  return null;
}

/** The one toast a batch settles to: Success when all made it, Error when none did, Alert otherwise. */
export function pickerUploadOutcome(outcomes: Status[]): ${ToastOutcome} {
  const uploaded = outcomes.filter((o) => o === "success").length;
  const taken = outcomes.filter((o) => o === "conflict").length;
  const failed = outcomes.length - uploaded - taken;
  if (uploaded === outcomes.length) return \`Uploaded \${countFiles(uploaded)} and added \${uploaded === 1 ? "it" : "them"} to the selection\`;
  if (uploaded === 0 && taken === 0) {
    return { kind: "error", title: failed === 1 ? "Couldn't upload the file" : \`Couldn't upload \${countFiles(failed)}\`, description: "Each file's error is shown in the picker." };
  }
  const problems = [taken > 0 ? \`\${countFiles(taken)} already \${taken === 1 ? "exists" : "exist"}\` : null, failed > 0 ? \`\${countFiles(failed)} failed\` : null].filter(Boolean);
  return { kind: "alert", title: \`Uploaded \${uploaded.toLocaleString()} of \${countFiles(outcomes.length)}\`, description: \`\${problems.join(", ")}. Review them in the picker.\` };
}

let nextId = 0;

export function PickerUpload({ folder, field, mapping, addToDraft }: PickerUploadProps) {
  const [items, setItems] = ${useState}<PickerUploadItem[]>([]);
  const [busy, setBusy] = ${useState}(false);
  const input = ${useRef}<HTMLInputElement>(null);
  const upload = ${useDriveUpload}();
  const { data: storageInfo } = ${useStorageConfig}();
  const uploadLimit = storageInfo?.uploadLimitBytes ?? null;

  const update = (id: string, patch: Partial<PickerUploadItem>) => setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));

  const uploadOne = async (item: PickerUploadItem): Promise<Status> => {
    const problem = uploadProblem(mapping, item.file, uploadLimit);
    if (problem) {
      update(item.id, { status: "error", error: problem });
      return "error";
    }
    update(item.id, { status: "uploading", error: undefined, existing: undefined });
    try {
      const formData = new FormData();
      formData.append("file", item.file);
      formData.append("folderId", folder);
      formData.append("displayName", item.name);
      formData.append("field", field);
      const result = await upload.mutateAsync(formData);
      if (result.status === "conflict") {
        update(item.id, { status: "conflict", error: result.message, existing: result.conflict });
        return "conflict";
      }
      update(item.id, { status: "success" });
      addToDraft([result.file.id]);
      return "success";
    } catch (err) {
      update(item.id, { status: "error", error: err instanceof Error ? err.message : "Upload failed" });
      return "error";
    }
  };

  // Uploads the given files one by one and reports them in one toast. Successful ones join the
  // draft; failures and taken names stay listed to retry, rename or resolve individually.
  const run = async (queue: PickerUploadItem[]) => {
    if (!queue.length || busy) return;
    setBusy(true);
    const work = async () => {
      const outcomes: Status[] = [];
      for (const item of queue) outcomes.push(await uploadOne(item));
      return outcomes;
    };
    try {
      await ${notify}.track(work(), {
        loading: \`Uploading \${countFiles(queue.length)}…\`,
        success: pickerUploadOutcome,
        error: "Upload failed",
      });
    } finally {
      setBusy(false);
    }
  };

  const add = (files: FileList) => {
    const added = Array.from(files).map((file) => ({ id: \`upload-\${nextId++}\`, file, name: file.name, status: "pending" as Status }));
    setItems((current) => [...current.filter((item) => item.status !== "success"), ...added]);
    void run(added);
  };

  const chooseExisting = (item: PickerUploadItem) => {
    if (!item.existing) return;
    addToDraft([item.existing.key]);
    setItems((current) => current.filter((other) => other.id !== item.id));
  };

  return (
    <div className="border-t border-border/50 p-3 space-y-2">
      <div className="flex items-center gap-2">
        <input
          ref={input}
          type="file"
          multiple={mapping.multiple}
          accept={mapping.acceptedMimeTypes?.join(",")}
          className="hidden"
          onChange={(event) => {
            if (event.target.files?.length) add(event.target.files);
            event.target.value = "";
          }}
        />
        <${Button} type="button" variant="outline" size="sm" disabled={busy || !folder} onClick={() => input.current?.click()}>
          {busy ? <${Loader2} className="w-3.5 h-3.5 animate-spin" /> : <${Upload} className="w-3.5 h-3.5" />}
          {folder ? \`Upload to \${folder.replace(/\\/$/, "").split("/").pop()}\` : "Upload"}
        </${Button}>
        <span className="text-xs text-muted-foreground">
          {folder ? "Uploaded files stay in Drive even if you don't save the record." : "Open a folder to upload into it."}
        </span>
      </div>

      {items.length > 0 && (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li key={item.id} className="text-xs space-y-1">
              <div className="flex items-center gap-2">
                {item.status === "uploading" && <${Loader2} className="w-3.5 h-3.5 animate-spin shrink-0" aria-label="Uploading" />}
                {item.status === "success" && <${CheckCircle2} className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-label="Uploaded" />}
                {(item.status === "error" || item.status === "conflict") && <${AlertCircle} className={${cn}("w-3.5 h-3.5 shrink-0", item.status === "conflict" ? "text-amber-400" : "text-rose-custom")} aria-label={item.status === "conflict" ? "Name taken" : "Failed"} />}
                {item.status === "pending" && <span className="w-3.5 h-3.5 shrink-0" />}
                {item.status === "conflict" ? (
                  <${Input}
                    value={item.name}
                    onChange={(event) => update(item.id, { name: event.target.value })}
                    className="h-7 text-xs font-mono flex-1"
                    aria-label={\`New name for \${item.file.name}\`}
                  />
                ) : (
                  <span className="truncate flex-1 font-mono">{item.name}</span>
                )}
                {item.status === "error" && (
                  <${Button} type="button" variant="ghost" size="icon-sm" disabled={busy} onClick={() => run([item])} aria-label={\`Retry \${item.name}\`}>
                    <${RotateCw} className="w-3 h-3" />
                  </${Button}>
                )}
                {item.status !== "uploading" && item.status !== "success" && (
                  <${Button} type="button" variant="ghost" size="icon-sm" onClick={() => setItems((current) => current.filter((other) => other.id !== item.id))} aria-label={\`Dismiss \${item.name}\`}>
                    <${X} className="w-3 h-3" />
                  </${Button}>
                )}
              </div>
              {item.error && <p className={${cn}("pl-5", item.status === "conflict" ? "text-amber-300" : "text-rose-custom")}>{item.error}</p>}
              {item.status === "conflict" && item.existing && (
                <div className="pl-5 flex flex-wrap gap-2">
                  <${Button} type="button" variant="outline" size="sm" onClick={() => chooseExisting(item)}>
                    Use the existing file
                  </${Button}>
                  <${Button} type="button" variant="outline" size="sm" disabled={busy || item.name.trim() === "" || item.name === item.existing.name} onClick={() => run([item])}>
                    Upload with this name
                  </${Button}>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writePickerUpload;
