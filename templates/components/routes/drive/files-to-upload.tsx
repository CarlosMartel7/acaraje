import { code, imp } from "ts-poet";

const useState = imp("useState@react")
const useCallback = imp("useCallback@react")
const ArrowUp = imp("ArrowUp@lucide-react")
const FileIcon = imp("File@lucide-react")
const X = imp("X@lucide-react")
const Loader2 = imp("Loader2@lucide-react")
const CheckCircle = imp("CheckCircle@lucide-react")
const AlertCircle = imp("AlertCircle@lucide-react")
const Pencil = imp("Pencil@lucide-react")
const cn = imp("cn@@/lib/utils")
const Button = imp("Button@@/components/ui/button")
const Input = imp("Input@@/components/ui/input")
const Card = imp("Card@@/components/ui/card")
const CardContent = imp("CardContent@@/components/ui/card")
const CardDescription = imp("CardDescription@@/components/ui/card")
const CardHeader = imp("CardHeader@@/components/ui/card")
const CardTitle = imp("CardTitle@@/components/ui/card")
const useDriveUpload = imp("useDriveUpload@@/query/hooks/use-drive")
const useStorageConfig = imp("useStorageConfig@@/query/hooks/use-drive")
const ConfirmDialog = imp("ConfirmDialog@@/components/ui/confirm-dialog")
const Copy = imp("Copy@lucide-react")
const notify = imp("notify@@/lib/notify")
const ToastOutcome = imp("t:ToastOutcome@@/lib/notify")

export const writeFilesToUpload = () => code`
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return \`\${bytes} B\`;
  if (bytes < 1024 * 1024) return \`\${(bytes / 1024).toFixed(1)} KB\`;
  return \`\${(bytes / (1024 * 1024)).toFixed(1)} MB\`;
}

interface FilesToUploadProps {
  files: Drive.SelectedFile[];
  setFiles: React.Dispatch<React.SetStateAction<Drive.SelectedFile[]>>;
  selectedFolder: Drive.SelectedFolder | null;
}

type UploadOutcome = "success" | "conflict" | "error";

const countFiles = (n: number) => \`\${n.toLocaleString()} \${n === 1 ? "file" : "files"}\`;

// The one toast an upload batch settles to: Success when every file made it, Error when none did
// and none was only waiting for review, Alert otherwise. The rows carry each file's details.
function uploadBatchOutcome(outcomes: UploadOutcome[], destination: string): ${ToastOutcome} {
  const uploaded = outcomes.filter((o) => o === "success").length;
  const conflicts = outcomes.filter((o) => o === "conflict").length;
  const failed = outcomes.filter((o) => o === "error").length;
  if (uploaded === outcomes.length) return \`Uploaded \${countFiles(uploaded)} to \${destination}\`;
  if (uploaded === 0 && conflicts === 0) {
    return { kind: "error", title: failed === 1 ? "Couldn't upload the file" : \`Couldn't upload \${countFiles(failed)}\`, description: "Each file's error is shown in the list." };
  }
  const problems = [
    conflicts > 0 ? \`\${countFiles(conflicts)} already \${conflicts === 1 ? "exists" : "exist"}\` : null,
    failed > 0 ? \`\${countFiles(failed)} failed\` : null,
  ].filter(Boolean);
  return {
    kind: "alert",
    title: \`Uploaded \${uploaded.toLocaleString()} of \${countFiles(outcomes.length)}\`,
    description: \`\${problems.join(", ")}. Review them in the list.\`,
  };
}

function tooLargeMessage(file: File, limit: number): string {
  return \`\${formatFileSize(file.size)} is more than the \${formatFileSize(limit)} upload limit\`;
}

export function FilesToUpload({ files, setFiles, selectedFolder }: FilesToUploadProps) {
  const [isDragging, setIsDragging] = ${useState}(false);
  const [isUploading, setIsUploading] = ${useState}(false);
  const [editingId, setEditingId] = ${useState}<string | null>(null);
  const [editingValue, setEditingValue] = ${useState}("");
  /** The conflicting file the admin is deciding whether to replace. */
  const [reviewing, setReviewing] = ${useState}<Drive.SelectedFile | null>(null);
  const uploadMutation = ${useDriveUpload}();
  const { data: storageInfo } = ${useStorageConfig}();
  const uploadLimit = storageInfo?.uploadLimitBytes ?? null;
  // The local Blob emulator can't guarantee a replace only hits the reviewed version, so there a
  // conflict can only be resolved by renaming (or deleting the existing file first).
  const replaceSupported = storageInfo?.replaceSupported ?? false;

  const updateFile = ${useCallback}(
    (id: string, patch: Partial<Drive.SelectedFile>) =>
      setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f))),
    [setFiles],
  );

  const addFiles = ${useCallback}(
    (newFiles: FileList | File[]) => {
      const fileArray = Array.from(newFiles);
      const added: Drive.SelectedFile[] = fileArray.map((file) => {
        const tooLarge = uploadLimit !== null && file.size > uploadLimit;
        return {
          file,
          id: \`\${file.name}-\${file.size}-\${Date.now()}-\${Math.random()}\`,
          displayName: file.name,
          status: tooLarge ? "error" : "pending",
          error: tooLarge ? tooLargeMessage(file, uploadLimit) : undefined,
        };
      });
      setFiles((prev) => [...prev, ...added]);
    },
    [setFiles, uploadLimit],
  );

  const removeFile = ${useCallback}(
    (id: string) => {
      setFiles((prev) => prev.filter((f) => f.id !== id));
      setEditingId((prev) => (prev === id ? null : prev));
    },
    [setFiles],
  );

  const startRename = ${useCallback}((item: Drive.SelectedFile) => {
    setEditingId(item.id);
    setEditingValue(item.displayName);
  }, []);

  const commitRename = ${useCallback}(() => {
    if (!editingId) return;
    const trimmed = editingValue.trim();
    setFiles((prev) =>
      prev.map((f) => {
        if (f.id !== editingId) return f;
        const displayName = trimmed || f.file.name;
        // A new name is a new path: the conflict no longer applies, so the file is queued again.
        if (f.status === "conflict" && displayName !== f.displayName) {
          return { ...f, displayName, status: "pending" as const, error: undefined, conflict: undefined };
        }
        return { ...f, displayName };
      }),
    );
    setEditingId(null);
    setEditingValue("");
  }, [editingId, editingValue, setFiles]);

  const cancelRename = ${useCallback}(() => {
    setEditingId(null);
    setEditingValue("");
  }, []);

  const handleDrop = ${useCallback}(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
    },
    [addFiles],
  );

  const handleDragOver = ${useCallback}((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = ${useCallback}((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }, []);

  const handleFileInput = ${useCallback}(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const input = e.target;
      if (input.files?.length) addFiles(input.files);
      input.value = "";
    },
    [addFiles],
  );

  /**
   * Uploads one file; with \`replaceVersion\`, it replaces the file the admin reviewed. The row shows
   * the file's own result; the returned outcome is for the toast that summarizes the action.
   */
  const uploadOne = async (item: Drive.SelectedFile, folderId: string, replaceVersion?: string): Promise<UploadOutcome> => {
    if (uploadLimit !== null && item.file.size > uploadLimit) {
      updateFile(item.id, { status: "error", error: tooLargeMessage(item.file, uploadLimit) });
      return "error";
    }
    updateFile(item.id, { status: "uploading", error: undefined });
    try {
      const formData = new FormData();
      formData.append("file", item.file);
      formData.append("folderId", folderId);
      formData.append("displayName", item.displayName);
      if (replaceVersion) formData.append("replaceVersion", replaceVersion);

      const result = await uploadMutation.mutateAsync(formData);
      if (result.status === "conflict") {
        updateFile(item.id, { status: "conflict", error: result.message, conflict: result.conflict, replaceVersion: undefined });
        return "conflict";
      }
      updateFile(item.id, { status: "success", error: undefined, conflict: undefined });
      return "success";
    } catch (err) {
      updateFile(item.id, { status: "error", error: err instanceof Error ? err.message : "Upload failed" });
      return "error";
    }
  };

  // Uploads every pending or failed file one by one and reports the batch in one toast. Each file's
  // own result (its error, or the existing file it would replace) stays on its row; when every file
  // made it the uploaded rows are cleared, otherwise the list stays for review and retry.
  const handleUpload = async () => {
    const folderId = selectedFolder?.folderId;
    if (!folderId?.trim()) return;
    const queue = files.filter((f) => f.status === "pending" || f.status === "error");
    if (queue.length === 0) return;

    setIsUploading(true);
    const run = async () => {
      const outcomes: UploadOutcome[] = [];
      for (const item of queue) outcomes.push(await uploadOne(item, folderId));
      return outcomes;
    };
    const outcomes = await ${notify}.track(run(), {
      loading: \`Uploading \${countFiles(queue.length)}…\`,
      success: (outcomes) => uploadBatchOutcome(outcomes, destination ?? folderId),
      error: "Upload failed",
    });
    setIsUploading(false);
    if (outcomes.every((o) => o === "success")) setFiles((prev) => prev.filter((f) => f.status !== "success"));
  };

  /** Replaces the existing file the admin reviewed, only if it is still that version. */
  const confirmReplace = async () => {
    const item = reviewing;
    const folderId = selectedFolder?.folderId;
    if (!item?.conflict || !folderId?.trim()) return;
    setIsUploading(true);
    await ${notify}.track(uploadOne(item, folderId, item.conflict.version), {
      loading: \`Replacing \${item.displayName}…\`,
      success: (outcome): ${ToastOutcome} => {
        if (outcome === "success") return \`Replaced \${item.displayName}\`;
        if (outcome === "conflict") return { kind: "alert", title: \`\${item.displayName} changed again\`, description: "Review the existing file in the list before replacing it." };
        return { kind: "error", title: \`Couldn't replace \${item.displayName}\`, description: "The error is shown in the list." };
      },
      error: "Replace failed",
    });
    setIsUploading(false);
    setReviewing(null);
  };

  const uploadable = files.filter((f) => f.status === "pending" || f.status === "error");
  const canUpload = Boolean(selectedFolder?.folderId?.trim()) && uploadable.length > 0 && !isUploading;
  const pendingCount = uploadable.length;

  const uploadCount = pendingCount;
  const destination = selectedFolder ? selectedFolder.name || selectedFolder.folderId : null;

  return (
    <div className="space-y-4">
      <${Card}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        className={${cn}(
          "border-dashed px-6 py-[52px] text-center transition-colors",
          isDragging ? "border-primary bg-primary/10" : "border-primary/60",
        )}
      >
        <input type="file" multiple onChange={handleFileInput} className="peer sr-only" id="drive-file-input" />
        <label
          htmlFor="drive-file-input"
          className="mx-auto flex max-w-sm cursor-pointer flex-col items-center rounded-xl p-2 peer-focus-visible:ring-2 peer-focus-visible:ring-primary/50"
        >
          <span className="mb-3.5 flex h-[54px] w-[54px] items-center justify-center rounded-[14px] bg-primary/15 text-primary">
            <${ArrowUp} className="h-6 w-6" />
          </span>
          <span className="text-sm font-semibold">{isDragging ? "Drop files here" : "Drop files here or click to browse"}</span>
          <span className="mt-1 text-xs text-muted-foreground">
            Any file type · multiple files supported{uploadLimit !== null && \` · up to \${formatFileSize(uploadLimit)} each\`}
          </span>
        </label>

        <p className={${cn}("mt-4 text-xs", destination ? "text-muted-foreground" : "text-warning")}>
          {destination ? (
            <>
              Uploading to <span className="font-mono text-foreground">{destination}</span>
            </>
          ) : (
            "Select a target folder above before uploading"
          )}
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <${Button} size="lg" onClick={handleUpload} disabled={!canUpload} className="h-10 px-6 text-xs">
            {isUploading && <${Loader2} className="h-4 w-4 animate-spin" />}
            {isUploading ? "Uploading…" : uploadCount > 0 ? \`Confirm Upload (\${uploadCount} file\${uploadCount !== 1 ? "s" : ""})\` : "Confirm Upload"}
          </${Button}>
        </div>
      </${Card}>

      {files.length > 0 && (
        <${Card} className="p-[18px]">
          <h2 className="mb-3 text-sm font-semibold">
            {files.length} file{files.length !== 1 ? "s" : ""} selected
          </h2>
          <ul className="max-h-64 divide-y divide-border overflow-y-auto">
            {files.map((item) => {
              const isEditing = editingId === item.id;
              const editable = item.status === "pending" || item.status === "error" || item.status === "conflict";
              return (
                <li key={item.id} className="flex items-center gap-3 py-2.5 text-xs">
                  <${FileIcon} className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {isEditing ? (
                      <${Input}
                        value={editingValue}
                        onChange={(e) => setEditingValue(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitRename();
                          if (e.key === "Escape") cancelRename();
                        }}
                        aria-label="File name"
                        className="h-8 min-w-0 flex-1 font-mono text-xs"
                        autoFocus
                      />
                    ) : (
                      <span className="truncate font-mono">{item.displayName}</span>
                    )}
                    {editable && !isEditing && (
                      <${Button}
                        variant="ghost"
                        size="icon-sm"
                        className="h-7 w-7 flex-shrink-0"
                        onClick={() => startRename(item)}
                        aria-label={\`Rename \${item.displayName}\`}
                        title="Rename file"
                      >
                        <${Pencil} className="h-3.5 w-3.5" />
                      </${Button}>
                    )}
                  </div>
                  {(item.status === "error" || item.status === "conflict") && item.error && (
                    <span className={${cn}("max-w-[45%] truncate text-[11px]", item.status === "conflict" ? "text-warning" : "text-destructive")} title={item.error}>
                      {item.error}
                    </span>
                  )}
                  {item.status === "conflict" && item.conflict && !replaceSupported && (
                    <span className="flex-shrink-0 text-[11px] text-muted-foreground" title="This store can't replace files safely">
                      Rename to upload
                    </span>
                  )}
                  {item.status === "conflict" && item.conflict && replaceSupported && (
                    <${Button}
                      variant="outline"
                      size="sm"
                      className="h-7 flex-shrink-0 px-2.5 text-[11px]"
                      onClick={() => setReviewing(item)}
                      disabled={isUploading}
                    >
                      <${Copy} className="h-3.5 w-3.5" />
                      Replace…
                    </${Button}>
                  )}
                  <span className="flex-shrink-0 font-mono text-[10px] text-muted-foreground">{formatFileSize(item.file.size)}</span>
                  {item.status === "uploading" && <${Loader2} className="h-4 w-4 flex-shrink-0 animate-spin text-primary" aria-label="Uploading" />}
                  {item.status === "success" && <${CheckCircle} className="h-4 w-4 flex-shrink-0 text-success" aria-label="Uploaded" />}
                  {item.status === "error" && <${AlertCircle} className="h-4 w-4 flex-shrink-0 text-destructive" aria-label="Upload failed" />}
                  {item.status === "conflict" && <${AlertCircle} className="h-4 w-4 flex-shrink-0 text-warning" aria-label="A file with this name exists" />}
                  {item.status !== "uploading" && (
                    <${Button}
                      variant="ghost"
                      size="icon-sm"
                      className="h-7 w-7 flex-shrink-0 hover:text-destructive"
                      onClick={() => removeFile(item.id)}
                      aria-label={\`Remove \${item.displayName}\`}
                    >
                      <${X} className="h-3.5 w-3.5" />
                    </${Button}>
                  )}
                </li>
              );
            })}
          </ul>
        </${Card}>
      )}

      <${ConfirmDialog}
        open={reviewing !== null}
        title={\`Replace "\${reviewing?.conflict?.name ?? ""}"?\`}
        description={
          reviewing?.conflict ? (
            <>
              The file in this folder ({formatFileSize(reviewing.conflict.size)}, last changed{" "}
              {new Date(reviewing.conflict.lastModified).toLocaleString()}) will be overwritten by the one you selected (
              {formatFileSize(reviewing.file.size)}). This can't be undone. If the file changes before you confirm, nothing is
              replaced. Cancel keeps the existing file; you can also rename yours instead.
            </>
          ) : null
        }
        confirmLabel="Replace"
        tone="destructive"
        busy={isUploading}
        onConfirm={confirmReplace}
        onCancel={() => setReviewing(null)}
      />
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeFilesToUpload;
