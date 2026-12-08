import { code, imp } from "ts-poet";

const Folder = imp("Folder@lucide-react")
const FileIcon = imp("File@lucide-react")
const Table = imp("Table@@/components/ui/table")
const TableBody = imp("TableBody@@/components/ui/table")
const TableCell = imp("TableCell@@/components/ui/table")
const TableHead = imp("TableHead@@/components/ui/table")
const TableHeader = imp("TableHeader@@/components/ui/table")
const TableRow = imp("TableRow@@/components/ui/table")
const Checkbox = imp("Checkbox@@/components/ui/checkbox")
const Button = imp("Button@@/components/ui/button")
const ExternalLink = imp("ExternalLink@lucide-react")
const Download = imp("Download@lucide-react")
const LinkIcon = imp("Link@lucide-react")
const Check = imp("Check@lucide-react")
const useState = imp("useState@react")
const driveFileUrl = imp("driveFileUrl@@/lib/storage/file-url")

export const writeFolderContentsTable = () => code`
function formatSize(bytes: number): string {
  if (bytes === 0) return "—";
  if (bytes < 1024) return \`\${bytes} B\`;
  if (bytes < 1024 * 1024) return \`\${(bytes / 1024).toFixed(1)} KB\`;
  return \`\${(bytes / (1024 * 1024)).toFixed(1)} MB\`;
}

function formatDate(d: Date): string {
  return new Date(d).toLocaleString(undefined, {
    dateStyle: "short",
    timeStyle: "short",
  });
}

/**
 * Open, download and, on a public store, copy the direct link of a file. Private files are opened
 * through the signed-in panel; the link is always built from the file's path when needed.
 */
function FileActions({ file }: { file: Storage.FileEntry }) {
  const [copied, setCopied] = ${useState}(false);
  const openUrl = file.publicUrl ?? ${driveFileUrl}(file.key);

  const copyLink = async () => {
    if (!file.publicUrl) return;
    await navigator.clipboard.writeText(file.publicUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex items-center justify-end gap-1">
      <${Button} asChild variant="ghost" size="icon-sm" className="h-7 w-7" title="Open">
        <a href={openUrl} target="_blank" rel="noopener noreferrer" aria-label={\`Open \${file.name}\`}>
          <${ExternalLink} className="h-3.5 w-3.5" />
        </a>
      </${Button}>
      <${Button} asChild variant="ghost" size="icon-sm" className="h-7 w-7" title="Download">
        <a href={${driveFileUrl}(file.key, { download: true })} aria-label={\`Download \${file.name}\`}>
          <${Download} className="h-3.5 w-3.5" />
        </a>
      </${Button}>
      {file.publicUrl && (
        <${Button}
          variant="ghost"
          size="icon-sm"
          className="h-7 w-7"
          onClick={copyLink}
          title={copied ? "Link copied" : "Copy public link (anyone with it can open the file)"}
          aria-label={\`Copy the public link of \${file.name}\`}
        >
          {copied ? <${Check} className="h-3.5 w-3.5 text-success" /> : <${LinkIcon} className="h-3.5 w-3.5" />}
        </${Button}>
      )}
    </div>
  );
}

interface FolderContentsTableProps {
  folders: Storage.FolderEntry[];
  files: Storage.FileEntry[];
  selectedItems: Drive.SelectedItems;
  onSelectionChange: (items: Drive.SelectedItems) => void;
  onFolderClick: (folderId: string) => void;
  className?: string;
}

export function FolderContentsTable({
  folders,
  files,
  selectedItems,
  onSelectionChange,
  onFolderClick,
  className,
}: FolderContentsTableProps) {
  const selectedFoldersSet = new Set(selectedItems.folders);
  const selectedFilesSet = new Set(selectedItems.files);
  const allFolderIds = folders.map((f) => f.id);
  const allFileKeys = files.map((f) => f.key);
  const allSelected = folders.length + files.length > 0 &&
    allFolderIds.every((id) => selectedFoldersSet.has(id)) &&
    allFileKeys.every((k) => selectedFilesSet.has(k));
  const someSelected = selectedFoldersSet.size > 0 || selectedFilesSet.size > 0;

  const toggleSelectAll = (checked: boolean | "indeterminate") => {
    if (checked === true) {
      onSelectionChange({
        folders: [...allFolderIds],
        files: [...allFileKeys],
      });
    } else {
      onSelectionChange({ folders: [], files: [] });
    }
  };

  const toggleFolder = (folderId: string, checked: boolean | "indeterminate") => {
    if (checked) {
      onSelectionChange({
        folders: [...selectedItems.folders, folderId],
        files: selectedItems.files,
      });
    } else {
      onSelectionChange({
        folders: selectedItems.folders.filter((id) => id !== folderId),
        files: selectedItems.files,
      });
    }
  };

  const toggleFile = (key: string, checked: boolean | "indeterminate") => {
    if (checked) {
      onSelectionChange({
        folders: selectedItems.folders,
        files: [...selectedItems.files, key],
      });
    } else {
      onSelectionChange({
        folders: selectedItems.folders,
        files: selectedItems.files.filter((k) => k !== key),
      });
    }
  };

  return (
    <div className={className}>
      <${Table}>
        <${TableHeader}>
          <${TableRow}>
            <${TableHead} className="w-10">
              <${Checkbox}
                checked={allSelected ? true : someSelected ? "indeterminate" : false}
                onCheckedChange={toggleSelectAll}
                aria-label="Select all"
              />
            </${TableHead}>
            <${TableHead}>Name</${TableHead}>
            <${TableHead}>CreatedAt</${TableHead}>
            <${TableHead}>Size</${TableHead}>
            <${TableHead} className="w-28 text-right">
              <span className="sr-only">Actions</span>
            </${TableHead}>
          </${TableRow}>
        </${TableHeader}>
        <${TableBody}>
          {folders.map((folder) => (
            <${TableRow}
              key={folder.id}
              className="cursor-pointer hover:bg-accent/50"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("[data-select]")) return;
                onFolderClick(folder.id);
              }}
            >
              <${TableCell} className="w-10" onClick={(e) => e.stopPropagation()}>
                <${Checkbox}
                  data-select
                  checked={selectedFoldersSet.has(folder.id)}
                  onCheckedChange={(c) => toggleFolder(folder.id, c)}
                  aria-label={\`Select \${folder.name}\`}
                />
              </${TableCell}>
              <${TableCell} className="font-medium">
                <div className="flex items-center gap-2">
                  <${Folder} className="w-4 h-4 text-primary/80 flex-shrink-0" />
                  <span>{folder.name}</span>
                </div>
              </${TableCell}>
              <${TableCell} className="text-muted-foreground">—</${TableCell}>
              <${TableCell} className="text-muted-foreground">—</${TableCell}>
              <${TableCell} />
            </${TableRow}>
          ))}
          {files.map((file) => (
            <${TableRow} key={file.key}>
              <${TableCell} className="w-10">
                <${Checkbox}
                  checked={selectedFilesSet.has(file.key)}
                  onCheckedChange={(c) => toggleFile(file.key, c)}
                  aria-label={\`Select \${file.name}\`}
                />
              </${TableCell}>
              <${TableCell}>
                <div className="flex items-center gap-2">
                  <${FileIcon} className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                  <span>{file.name}</span>
                </div>
              </${TableCell}>
              <${TableCell} className="text-muted-foreground">
                {formatDate(file.lastModified)}
              </${TableCell}>
              <${TableCell} className="text-muted-foreground font-mono text-xs">
                {formatSize(file.size)}
              </${TableCell}>
              <${TableCell}>
                <FileActions file={file} />
              </${TableCell}>
            </${TableRow}>
          ))}
        </${TableBody}>
      </${Table}>
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeFolderContentsTable;
