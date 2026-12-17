import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react")
const useState = imp("useState@react")
const notify = imp("notify@@/lib/notify")
const useDeleteDriveSelection = imp("useDeleteDriveSelection@@/query/hooks/use-drive")
const useDriveContents = imp("useDriveContents@@/query/hooks/use-drive")

export const writeDriveViewApiCalls = () => code`
export default function AcarajeCalls_drive_view() {
  const ROOT = "";
  const [currentPrefix, setCurrentPrefix] = ${useState}(ROOT);
  const [selectedItems, setSelectedItems] = ${useState}<Drive.SelectedItems>({ folders: [], files: [] });

  const { data, isFetched, isError, error, refetch, isFetching } = ${useDriveContents}(currentPrefix);
  const deleteSelection = ${useDeleteDriveSelection}(currentPrefix);

  const folders = data?.folders ?? [];
  const files = data?.files ?? [];

  ${useEffect}(() => {
    setSelectedItems({ folders: [], files: [] });
  }, [currentPrefix]);

  const handleFolderClick = (folderId: string) => {
    setCurrentPrefix(folderId);
  };

  // Deleting asks first; the confirmation names how many folders (with everything inside) go.
  const [confirmingDelete, setConfirmingDelete] = ${useState}(false);

  const handleDeleteSelected = () => {
    if (selectedItems.folders.length === 0 && selectedItems.files.length === 0) return;
    setConfirmingDelete(true);
  };

  const cancelDelete = () => setConfirmingDelete(false);

  // One toast per confirmed deletion. On failure the listing is refetched (see
  // useDeleteDriveSelection), so files a partial deletion left behind show up again; the route's
  // message says how many remain and is written for the admin (lib/storage/errors.ts).
  const confirmDelete = async () => {
    const count = selectedItems.folders.length + selectedItems.files.length;
    const items = \`\${count.toLocaleString()} \${count === 1 ? "item" : "items"}\`;
    try {
      await ${notify}.track(deleteSelection.mutateAsync({ folders: selectedItems.folders, files: selectedItems.files }), {
        loading: \`Deleting \${items}…\`,
        success: \`Deleted \${items}\`,
        error: (err) => ({
          title: count === 1 ? "Couldn't delete the item" : "Couldn't delete every selected item",
          description: err instanceof Error && err.message ? err.message : "Try again.",
        }),
      });
    } catch {
      // Reported above.
    } finally {
      setSelectedItems({ folders: [], files: [] });
      setConfirmingDelete(false);
    }
  };

  return {
    ROOT,
    currentPrefix,
    setCurrentPrefix,
    folders,
    files,
    hasLoaded: isFetched,
    /** The storage read's failure, shown in place of the listing (it would otherwise look empty). */
    loadError: isError ? error : null,
    retryLoad: () => void refetch(),
    retrying: isFetching,
    deleting: deleteSelection.isPending,
    selectedItems,
    setSelectedItems,
    handleFolderClick,
    handleDeleteSelected,
    confirmingDelete,
    confirmDelete,
    cancelDelete,
  };
}
`;

export default writeDriveViewApiCalls;
