import { code, imp } from "ts-poet";

const useMutation = imp("useMutation@@tanstack/react-query")
const useQuery = imp("useQuery@@tanstack/react-query")
const useQueryClient = imp("useQueryClient@@tanstack/react-query")
const useTRPC = imp("useTRPC@@/lib/trpc/client")
const useTRPCClient = imp("useTRPCClient@@/lib/trpc/client")

// tRPC flavor of templates/query/hooks/use-drive.ts — same exports, same return shapes.
export const writeTrpcUseDriveHook = () => code`
export interface RawDriveFolder {
  id: string;
  name: string;
  parents?: string[];
  webViewLink?: string;
}

/** Which storage provider the panel was generated for. */
export function useStorageConfig() {
  const trpc = ${useTRPC}();
  return ${useQuery}(trpc.drive.storageConfig.queryOptions(undefined, { staleTime: Infinity }));
}

export function useDriveFolders() {
  const trpc = ${useTRPC}();
  // A storage failure is reported once, with the route's message (e.g. start the emulator);
  // retrying an unreachable store only keeps the page loading for longer.
  return ${useQuery}(trpc.drive.folders.queryOptions(undefined, { retry: false }));
}

export function useCreateDriveFolder() {
  const trpc = ${useTRPC}();
  const queryClient = ${useQueryClient}();
  return ${useMutation}(
    trpc.drive.createFolder.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(trpc.drive.folders.queryFilter()),
    }),
  );
}

export function useDeleteDriveFolder() {
  const trpcClient = ${useTRPCClient}();
  const trpc = ${useTRPC}();
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    mutationFn: (folderId: string) => trpcClient.drive.deleteFolder.mutate({ folderId }),
    // Refetch after failures too: a partial deletion leaves some files, and the lists must show them.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries(trpc.drive.folders.queryFilter()),
        queryClient.invalidateQueries(trpc.drive.contents.queryFilter()),
      ]),
  });
}

export function useDriveContents(prefix: string) {
  const trpc = ${useTRPC}();
  // Same typing as the REST hook: lastModified is declared a Date in Storage.FileEntry, though it
  // arrives as an ISO string over JSON in both flavors.
  return ${useQuery}(
    trpc.drive.contents.queryOptions({ prefix }, { select: (data) => data as unknown as Storage.FolderContentsResult, retry: false }),
  );
}

export function useDeleteDriveSelection(prefix: string) {
  const trpc = ${useTRPC}();
  const queryClient = ${useQueryClient}();
  return ${useMutation}(
    trpc.drive.deleteSelection.mutationOptions({
      // Refetch after failures too: a partial deletion leaves some files, and the lists must show them.
      onSettled: () =>
        Promise.all([
          queryClient.invalidateQueries(trpc.drive.contents.queryFilter({ prefix })),
          queryClient.invalidateQueries(trpc.drive.folders.queryFilter()),
        ]),
    }),
  );
}

/** Takes the FormData files-to-upload.tsx builds (file, folderId, displayName, replaceVersion).
 *  A file already at the path resolves as a conflict for the admin to review, not as an error. */
export function useDriveUpload() {
  const trpcClient = ${useTRPCClient}();
  const trpc = ${useTRPC}();
  const queryClient = ${useQueryClient}();
  return ${useMutation}({
    // The folder's listing shows what was uploaded (the record forms' picker browses it).
    onSettled: (_data, _error, formData) => {
      const prefix = formData.get("folderId");
      if (typeof prefix === "string") void queryClient.invalidateQueries(trpc.drive.contents.queryFilter({ prefix }));
    },
    mutationFn: (formData: FormData): Promise<Storage.UploadResult> => trpcClient.drive.upload.mutate(formData),
  });
}
`.toString({ prefix: '"use client";' });

export default writeTrpcUseDriveHook;
