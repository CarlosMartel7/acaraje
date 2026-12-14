import { code } from "ts-poet";

export const writeGcsFolders = () => code`
import { getGcsClient, getGcsStorage } from "./storage";
import { getGcsConfig } from "./config";
import { StorageRequestError } from "./errors";
import { assertWritableKey, overlapsReservedFolder } from "./protected";
import {
  deletableFolderPrefix,
  normalizeFolderPrefix,
  sanitizeFolderSegment,
  collectFolderPrefixesFromKeys,
  folderRecordsFromPrefixes,
} from "./paths";

export async function listGcsFoldersFlat(): Promise<Storage.FolderRecord[]> {
  const bucket = getGcsConfig().bucket;
  const [files] = await getGcsClient().bucket(bucket).getFiles();
  const keys = files.map((f) => f.name);
  const prefixes = collectFolderPrefixesFromKeys(keys);
  return folderRecordsFromPrefixes(prefixes).filter((folder) => !overlapsReservedFolder(folder.id));
}

export async function createGcsFolder(parentId: string | undefined, name: string): Promise<{ id: string; name: string }> {
  const segment = sanitizeFolderSegment(name);
  const parent = parentId ? normalizeFolderPrefix(parentId) : "";
  const id = parent + segment + "/";
  const key = id + ".keep";
  assertWritableKey(key);
  await getGcsStorage().uploadFile(key, Buffer.alloc(0), { contentType: "application/octet-stream" });
  return { id, name: segment };
}

export async function deleteGcsFolderRecursive(folderId: string): Promise<void> {
  const bucket = getGcsConfig().bucket;
  // Never the empty prefix, which would match every object in the bucket.
  const normalized = deletableFolderPrefix(folderId);
  if (!normalized) throw new StorageRequestError("The storage root can't be deleted: choose a folder");
  if (overlapsReservedFolder(folderId)) throw new StorageRequestError("The reserved preset namespace can't be changed or deleted from Drive");
  await getGcsClient().bucket(bucket).deleteFiles({ prefix: normalized });
}
`;

export default writeGcsFolders;
