import { code } from "ts-poet";

export const writeVercelBlobFolders = () => code`
import { deleteBlobs, getVercelBlobStorage, listAllBlobs } from "./storage";
import { PartialDeletionError, StorageRequestError } from "./errors";
import { assertWritableKey, overlapsReservedFolder } from "./protected";
import {
  deletableFolderPrefix,
  normalizeFolderPrefix,
  sanitizeFolderSegment,
  collectFolderPrefixesFromKeys,
  folderRecordsFromPrefixes,
} from "./paths";

/** The store's delete call takes at most this many objects. */
const DELETE_BATCH_SIZE = 1000;

export async function listVercelBlobFoldersFlat(): Promise<Storage.FolderRecord[]> {
  const keys = (await listAllBlobs()).map((blob) => blob.pathname);
  const prefixes = collectFolderPrefixesFromKeys(keys);
  return folderRecordsFromPrefixes(prefixes).filter((folder) => !overlapsReservedFolder(folder.id));
}

export async function createVercelBlobFolder(parentId: string | undefined, name: string): Promise<{ id: string; name: string }> {
  const segment = sanitizeFolderSegment(name);
  const parent = parentId ? normalizeFolderPrefix(parentId) : "";
  const id = parent + segment + "/";
  // Blob has no folders, only paths: an empty folder exists through this hidden marker.
  const key = id + ".keep";
  assertWritableKey(key);
  await getVercelBlobStorage().uploadFile(key, Buffer.alloc(0), { contentType: "application/octet-stream" });
  return { id, name: segment };
}

/**
 * Deletes every object under the folder's exact prefix, nested files and ".keep" markers included,
 * in batches. Every batch is attempted: if all of them fail, the first error is thrown; if only
 * some do, PartialDeletionError lists the objects that may remain.
 */
export async function deleteVercelBlobFolderRecursive(folderId: string): Promise<void> {
  // Never the empty prefix, which would match every object in the store.
  const prefix = deletableFolderPrefix(folderId);
  if (!prefix) throw new StorageRequestError("The storage root can't be deleted: choose a folder");
  if (overlapsReservedFolder(folderId)) throw new StorageRequestError("The reserved preset namespace can't be changed or deleted from Drive");

  const keys = (await listAllBlobs(prefix)).map((blob) => blob.pathname);
  const remaining: string[] = [];
  let firstError: unknown;
  for (let i = 0; i < keys.length; i += DELETE_BATCH_SIZE) {
    const batch = keys.slice(i, i + DELETE_BATCH_SIZE);
    try {
      await deleteBlobs(batch);
    } catch (err) {
      remaining.push(...batch);
      firstError ??= err;
    }
  }
  if (remaining.length === 0) return;
  if (remaining.length === keys.length) throw firstError;
  throw new PartialDeletionError(remaining);
}
`;

export default writeVercelBlobFolders;
