import { code, imp } from "ts-poet";

const useMutation = imp("useMutation@@tanstack/react-query")
const useQuery = imp("useQuery@@tanstack/react-query")
const useQueryClient = imp("useQueryClient@@tanstack/react-query")
const apiGet = imp("apiGet@@/lib/query/api")
const apiMutate = imp("apiMutate@@/lib/query/api")
const queryKeys = imp("queryKeys@@/lib/query/keys")

export const writeUseDriveHook = () => code`
export interface RawDriveFolder {
  id: string;
  name: string;
  parents?: string[];
  webViewLink?: string;
}

/** Which storage provider the panel was generated for. */
export function useStorageConfig() {
  return ${useQuery}({
    queryKey: ${queryKeys}.drive.storageConfig,
    queryFn: () => ${apiGet}<Storage.StorageInfo>("/api/drive/storage-config"),
    staleTime: Infinity,
  });
}

export function useDriveFolders() {
  return ${useQuery}({
    queryKey: ${queryKeys}.drive.folders,
    queryFn: () => ${apiGet}<{ folders: RawDriveFolder[] }>("/api/drive/folders"),
    // A storage failure is reported once, with the route's message (e.g. start the emulator);
    // retrying an unreachable store only keeps the page loading for longer.
    retry: false,
  });
}

export function useCreateDriveFolder() {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (payload: { name: string; parentId?: string }) =>
      ${apiMutate}<{ id: string; name: string; webViewLink?: string }>("/api/drive/folders", {
        method: "POST",
        body: payload,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ${queryKeys}.drive.folders }),
  });
}

export function useDeleteDriveFolder() {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (folderId: string) =>
      ${apiMutate}(\`/api/drive/folders?folderId=\${encodeURIComponent(folderId)}\`, { method: "DELETE" }),
    // Refetch after failures too: a partial deletion leaves some files, and the lists must show them.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ${queryKeys}.drive.folders }),
        queryClient.invalidateQueries({ queryKey: ["drive", "contents"] }),
      ]),
  });
}

export function useDriveContents(prefix: string) {
  return ${useQuery}({
    queryKey: ${queryKeys}.drive.contents(prefix),
    queryFn: () => ${apiGet}<Storage.FolderContentsResult>(\`/api/drive/contents?prefix=\${encodeURIComponent(prefix)}\`),
    // See useDriveFolders.
    retry: false,
  });
}

export function useDeleteDriveSelection(prefix: string) {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (payload: { folders: string[]; files: string[] }) =>
      ${apiMutate}("/api/drive/delete", { method: "POST", body: payload }),
    // Refetch after failures too: a partial deletion leaves some files, and the lists must show them.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ${queryKeys}.drive.contents(prefix) }),
        queryClient.invalidateQueries({ queryKey: ${queryKeys}.drive.folders }),
      ]),
  });
}

/** Takes the FormData files-to-upload.tsx builds (file, folderId, displayName, replaceVersion).
 *  Posted as-is rather than through apiMutate, which JSON-encodes its body. A file already at the
 *  path (409) resolves as a conflict for the admin to review, not as an error. */
export function useDriveUpload() {
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    // The folder's listing shows what was uploaded (the record forms' picker browses it).
    onSettled: (_data, _error, formData) => {
      const folderId = formData.get("folderId");
      if (typeof folderId === "string") void queryClient.invalidateQueries({ queryKey: ${queryKeys}.drive.contents(folderId) });
    },
    mutationFn: async (formData: FormData): Promise<Storage.UploadResult> => {
      const res = await fetch("/api/drive/upload", { method: "POST", body: formData, credentials: "include" });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data?.status === "conflict") return data as Storage.UploadResult;
      if (res.status === 413 && !data?.error) throw new Error("The file is larger than the panel's server accepts.");
      if (!res.ok) throw new Error(data?.error || \`Upload failed: \${res.status}\`);
      return data as Storage.UploadResult;
    },
  });
}
`.toString({ prefix: '"use client";' });

export default writeUseDriveHook;
