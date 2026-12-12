import { code } from "ts-poet";
import { StorageProvider, storageIdentifier } from "../../../src/shared/storage";

// The one deletion entry point the drive routes use, for every provider: it validates the whole
// request before deleting anything, then attempts every item and reports what remains.
export const writeStorageDelete = (storage: StorageProvider) => {
  const id = storageIdentifier(storage);
  return code`
import { get${id}Storage } from "./storage";
import { delete${id}FolderRecursive } from "./folders";
import { deletableFolderPrefix } from "./paths";
import { PartialDeletionError, StorageRequestError } from "./errors";
import { assertDeletable } from "./protected";

export interface StorageDeletion {
  /** Exact object paths. */
  files: string[];
  /** Folder ids; each folder is deleted with everything under its exact prefix. */
  folders: string[];
}

/**
 * Deletes the selected files and folders. A blank file path, a blank or root folder, or a protected
 * file (or a folder holding one) rejects the whole request before anything is deleted. Every item
 * is then attempted: if all of them fail the same way, that error is thrown; if only some fail,
 * PartialDeletionError lists what remains.
 */
export async function deleteStorageSelection({ files, folders }: StorageDeletion): Promise<void> {
  if (files.length === 0 && folders.length === 0) {
    throw new StorageRequestError("No files or folders to delete");
  }
  if (files.some((key) => !key.trim())) {
    throw new StorageRequestError("File paths cannot be blank");
  }
  const prefixes = folders.map((folderId) => {
    const prefix = deletableFolderPrefix(folderId);
    if (!prefix) throw new StorageRequestError("The storage root can't be deleted: choose a folder");
    return prefix;
  });
  // The panel's own files (lib/storage/protected.ts) are never removed, alone or with their folder.
  assertDeletable({ files, folders });

  const storage = get${id}Storage();
  const remaining: string[] = [];
  const failures: unknown[] = [];
  let attempted = 0;

  for (const key of files) {
    attempted++;
    try {
      await storage.deleteFile(key);
    } catch (err) {
      remaining.push(key);
      failures.push(err);
    }
  }
  for (const prefix of prefixes) {
    attempted++;
    try {
      await delete${id}FolderRecursive(prefix);
    } catch (err) {
      remaining.push(...(err instanceof PartialDeletionError ? err.remaining : [prefix]));
      failures.push(err);
    }
  }

  if (failures.length === 0) return;
  const nothingDeleted = failures.length === attempted && !failures.some((err) => err instanceof PartialDeletionError);
  if (nothingDeleted) throw failures[0];
  throw new PartialDeletionError(remaining);
}
`;
};

export default writeStorageDelete;
