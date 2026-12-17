import { code, imp } from "ts-poet";

const Dispatch = imp("t:Dispatch@react")
const SetStateAction = imp("t:SetStateAction@react")
const FolderOpen = imp("FolderOpen@lucide-react")
const ArrowRight = imp("ArrowRight@lucide-react")
const Link = imp("Link=next/link")
const Button = imp("Button@@/components/ui/button")
const acarajePath = imp("acarajePath@@/lib/acaraje-routes")
const Card = imp("Card@@/components/ui/card")
const FolderTree = imp("FolderTree@./folder-tree")
const AcarajeCalls_drive = imp("AcarajeCalls_drive=./[[api-calls]]")
const ConfirmDialog = imp("ConfirmDialog@@/components/ui/confirm-dialog")

export const writeTargetFolderComponent = () => code`
function removeFolderFromTree(nodes: Drive.FolderNode[], id: string): Drive.FolderNode[] {
  return nodes
    .filter((n) => n.id !== id)
    .map((n) => ({
      ...n,
      children: n.children ? removeFolderFromTree(n.children, id) : undefined,
    }));
}

function renameFolderInTree(nodes: Drive.FolderNode[], id: string, newName: string): Drive.FolderNode[] {
  return nodes.map((n) =>
    n.id === id
      ? { ...n, name: newName }
      : {
        ...n,
        children: n.children ? renameFolderInTree(n.children, id, newName) : undefined,
      },
  );
}

function addSubfolderToTree(
  nodes: Drive.FolderNode[],
  parentId: string,
  newFolder: Drive.FolderNode,
): Drive.FolderNode[] {
  return nodes.map((n) =>
    n.id === parentId
      ? {
        ...n,
        children: [...(n.children || []), newFolder],
      }
      : {
        ...n,
        children: n.children ? addSubfolderToTree(n.children, parentId, newFolder) : undefined,
      },
  );
}

interface TargetFolderProps {
  value: Drive.SelectedFolder | null;
  onChange: (value: Drive.SelectedFolder | null) => void;
  folders: Drive.FolderNode[];
  setFolders: ${Dispatch}<${SetStateAction}<Drive.FolderNode[]>>;
}

export function TargetFolder({ value, onChange, folders, setFolders }: TargetFolderProps) {
  const { handleDelete, handleRename, handleCreatefolder, pendingDelete, confirmDelete, cancelDelete, deletingFolder } = ${AcarajeCalls_drive}(
    setFolders,
    removeFolderFromTree,
    renameFolderInTree,
    addSubfolderToTree,
    onChange,
    value,
  );

  return (
    <${Card} className="p-[18px]">
      <div className="mb-3.5 flex items-center gap-3">
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-secondary text-foreground/90">
          <${FolderOpen} className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Target folder</h2>
          <p className="text-[11px] text-muted-foreground">Select a folder, or create, rename and delete folders</p>
        </div>
        <${Button} asChild variant="outline" size="sm" className="flex-shrink-0">
          <${Link} href={${acarajePath}("/drive/view")}>
            View files
            <${ArrowRight} className="h-3.5 w-3.5" />
          </${Link}>
        </${Button}>
      </div>
      <div className="max-h-[320px] overflow-y-auto rounded-lg border border-border bg-background/40 p-1.5">
          <${FolderTree}
            folders={folders}
            selectedId={value?.folderId ?? null}
            onSelect={(folder) => onChange({ folderId: folder.id, name: folder.name })}
            onDelete={handleDelete}
            onRename={handleRename}
            onCreateFolder={handleCreatefolder}
            defaultExpanded={new Set(["root", "1abc", "2def", "3ghi"])}
          />
      </div>
      <${ConfirmDialog}
        open={pendingDelete !== null}
        title={\`Delete folder "\${pendingDelete?.name ?? ""}"?\`}
        description="Every file and subfolder inside it is deleted too. This can't be undone."
        confirmLabel="Delete folder"
        tone="destructive"
        busy={deletingFolder}
        onConfirm={() => void confirmDelete()}
        onCancel={cancelDelete}
      />
    </${Card}>
  );
}
`.toString({ prefix: '"use client";' });

export default writeTargetFolderComponent;
