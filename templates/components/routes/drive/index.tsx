import { code, imp } from "ts-poet";

const useState = imp("useState@react")
const useEffect = imp("useEffect@react")
const useSearchParams = imp("useSearchParams@next/navigation")
const SelectDrive = imp("SelectDrive@@/components/routes/drive/select-drive")
const TargetFolder = imp("TargetFolder@@/components/routes/drive/target-folder")
const FilesToUpload = imp("FilesToUpload@@/components/routes/drive/files-to-upload")
const DriveStorageError = imp("DriveStorageError@@/components/routes/drive/storage-error")
const DriveUploadHeader = imp("DriveUploadHeader@@/components/routes/skeletons")
const DriveUploadBodySkeleton = imp("DriveUploadBodySkeleton@@/components/routes/skeletons")
const useDriveFolders = imp("useDriveFolders@@/query/hooks/use-drive")
const useStorageConfig = imp("useStorageConfig@@/query/hooks/use-drive")
const RawDriveFolder = imp("t:RawDriveFolder@@/query/hooks/use-drive")

export const writeDrivePage = () => code`
function structureFolders(folders: ${RawDriveFolder}[]): Drive.FolderNode[] {
  const filtered = folders.filter((f) => f.parents?.[0] !== f.id);
  const byId = new Map<string, Drive.FolderNode>();
  for (const f of filtered) {
    byId.set(f.id, { id: f.id, name: f.name, children: [], webViewLink: f.webViewLink });
  }
  const roots: Drive.FolderNode[] = [];
  for (const f of filtered) {
    const node = byId.get(f.id)!;
    const parentId = f.parents?.[0];
    if (!parentId || !byId.has(parentId)) {
      roots.push(node);
    } else {
      const parent = byId.get(parentId)!;
      (parent.children ??= []).push(node);
    }
  }
  roots.sort((a, b) => a.name.localeCompare(b.name));
  for (const node of byId.values()) {
    if (node.children?.length) node.children.sort((a, b) => a.name.localeCompare(b.name));
  }
  return roots;
}

export default function DrivePageInner() {
  const searchParams = ${useSearchParams}();
  const [selectedFolder, setSelectedFolder] = ${useState}<Drive.SelectedFolder | null>(null);
  const [files, setFiles] = ${useState}<Drive.SelectedFile[]>([]);
  const [fetchedFolders, setFetchedFolders] = ${useState}<Drive.FolderNode[]>([]);

  const { data: storageInfo } = ${useStorageConfig}();
  const {
    data: foldersData,
    isLoading: foldersLoading,
    isError: foldersError,
    error: foldersFailure,
    refetch: refetchFolders,
    isFetching: foldersFetching,
  } = ${useDriveFolders}();

  ${useEffect}(() => {
    const id = searchParams.get("folderId");
    if (id) setSelectedFolder({ folderId: id, name: "" });
  }, [searchParams]);

  ${useEffect}(() => {
    if (foldersData) setFetchedFolders(structureFolders(foldersData.folders ?? []));
  }, [foldersData]);

  return (
    <div className="space-y-5 p-6 animate-in">
      <${DriveUploadHeader} />

      {foldersLoading ? (
        <${DriveUploadBodySkeleton} />
      ) : foldersError ? (
        // Nothing here works without storage: say why instead of an empty folder tree.
        <div className="space-y-4">
          <${SelectDrive} value={storageInfo?.driver} status="error" />
          <${DriveStorageError} error={foldersFailure} onRetry={() => void refetchFolders()} retrying={foldersFetching} />
        </div>
      ) : (
        <>
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr))]">
            <${SelectDrive} value={storageInfo?.driver} status="connected" />
            <${TargetFolder}
              value={selectedFolder}
              onChange={setSelectedFolder}
              folders={fetchedFolders || []}
              setFolders={setFetchedFolders}
            />
          </div>
          <${FilesToUpload} files={files} setFiles={setFiles} selectedFolder={selectedFolder} />
        </>
      )}
    </div>
  );
}
`;

export default writeDrivePage;
