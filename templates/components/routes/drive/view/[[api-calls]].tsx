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

  const { data, isFetched } = ${useDriveContents}(currentPrefix);
  const deleteSelection = ${useDeleteDriveSelection}(currentPrefix);

  const folders = data?.folders ?? [];
  const files = data?.files ?? [];

  ${useEffect}(() => {
    setSelectedItems({ folders: [], files: [] });
  }, [currentPrefix]);

  const handleFolderClick = (folderId: string) => {
    setCurrentPrefix(folderId);
  };

  // The route deletes every item or stops at the first failure without saying how far it got, so
  // a failure reports no count; the contents refresh either way and show what remains.
  const handleDeleteSelected = async () => {
    const count = selectedItems.folders.length + selectedItems.files.length;
    if (count === 0) return;
    const items = \`\${count.toLocaleString()} \${count === 1 ? "item" : "items"}\`;
    try {
      await ${notify}.track(deleteSelection.mutateAsync({ folders: selectedItems.folders, files: selectedItems.files }), {
        loading: \`Deleting \${items}…\`,
        success: \`Deleted \${items}\`,
        error: {
          title: count === 1 ? "Couldn't delete the item" : "Couldn't delete every selected item",
          description: count === 1 ? "The storage service reported an error. Try again." : "Some may already be gone. The list now shows what remains.",
        },
      });
    } catch {
      return;
    }
    setSelectedItems({ folders: [], files: [] });
  };

  return {
    ROOT,
    currentPrefix,
    setCurrentPrefix,
    folders,
    files,
    hasLoaded: isFetched,
    deleting: deleteSelection.isPending,
    selectedItems,
    setSelectedItems,
    handleFolderClick,
    handleDeleteSelected,
  };
}
`;

export default writeDriveViewApiCalls;
