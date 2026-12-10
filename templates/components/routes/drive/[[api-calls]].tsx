import { code, imp } from "ts-poet";

const Dispatch = imp("t:Dispatch@react")
const SetStateAction = imp("t:SetStateAction@react")
const useCallback = imp("useCallback@react")
const useState = imp("useState@react")
const notify = imp("notify@@/lib/notify")
const useCreateDriveFolder = imp("useCreateDriveFolder@@/query/hooks/use-drive")
const useDeleteDriveFolder = imp("useDeleteDriveFolder@@/query/hooks/use-drive")

export const writeDriveApiCalls = () => code`
export default function AcarajeCalls_drive(
  setFolders: ${Dispatch}<${SetStateAction}<Drive.FolderNode[]>>,
  removeFolderFromTree: any,
  renameFolderInTree: any,
  addSubfolderToTree: any,
  onChange: any,
  value: any,
) {
  const deleteFolder = ${useDeleteDriveFolder}();
  const createFolder = ${useCreateDriveFolder}();
  // The folder whose deletion is waiting for confirmation.
  const [pendingDelete, setPendingDelete] = ${useState}<Drive.FolderNode | null>(null);

  const handleDelete = ${useCallback}((folder: Drive.FolderNode) => setPendingDelete(folder), []);
  const cancelDelete = ${useCallback}(() => setPendingDelete(null), []);

  // One toast per confirmed deletion. On failure the folder list is refetched (see
  // useDeleteDriveFolder), so a partially deleted folder stays visible with whatever is left in it;
  // the storage routes' messages are written for the admin (lib/storage/errors.ts).
  const confirmDelete = ${useCallback}(async () => {
    const folder = pendingDelete;
    if (!folder) return;
    try {
      await ${notify}.track(
        (async () => {
          await deleteFolder.mutateAsync(folder.id);
          setFolders((prev) => removeFolderFromTree(prev, folder.id));
          if (value?.folderId === folder.id) onChange(null);
        })(),
        {
          loading: \`Deleting "\${folder.name}"…\`,
          success: \`Folder "\${folder.name}" deleted\`,
          error: (err) => ({ title: \`Couldn't delete "\${folder.name}"\`, description: err instanceof Error && err.message ? err.message : "Try again." }),
        },
      );
    } catch {
      // Reported above.
    } finally {
      setPendingDelete(null);
    }
  }, [pendingDelete, deleteFolder, onChange, value]);

  const handleRename = ${useCallback}((folder: Drive.FolderNode, newName: string) => {
    setFolders((prev) => renameFolderInTree(prev, folder.id, newName));
  }, []);

  const handleCreatefolder = ${useCallback}(
    (parent?: Drive.FolderNode, name?: string) => {
      ${notify}.track(
        (async () => {
          const data = await createFolder.mutateAsync({
            name: name?.trim() || "New folder",
            parentId: parent ? parent.id : undefined,
          });

          const newFolder: Drive.FolderNode = {
            id: data.id,
            name: data.name ?? name?.trim() ?? "New folder",
            children: [],
            webViewLink: data.webViewLink,
          };

          if (parent) {
            setFolders((prev) => addSubfolderToTree(prev, parent.id, newFolder));
          } else {
            setFolders((prev) => [...prev, newFolder]);
          }
          return newFolder;
        })(),
        {
          loading: "Creating folder…",
          success: (data) => \`Folder "\${data?.name ?? "New folder"}" created\`,
          error: (err) => ({ title: "Couldn't create the folder", description: err instanceof Error && err.message ? err.message : "Try again." }),
        },
      ).catch(() => {});
    },
    [createFolder],
  );

  return {
    handleDelete,
    handleRename,
    handleCreatefolder,
    pendingDelete,
    confirmDelete,
    cancelDelete,
    deletingFolder: deleteFolder.isPending,
  };
}
`;

export default writeDriveApiCalls;
