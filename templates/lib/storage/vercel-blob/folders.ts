import { code, imp } from "ts-poet";

const del = imp("del@@vercel/blob");

export const writeVercelBlobFolders = () => code`
import { getVercelBlobStorage, listAllBlobs } from "./storage";
import {
  normalizeFolderPrefix,
  sanitizeFolderSegment,
  collectFolderPrefixesFromKeys,
  folderRecordsFromPrefixes,
} from "./paths";

export async function listVercelBlobFoldersFlat(): Promise<Storage.FolderRecord[]> {
  const keys = (await listAllBlobs()).map((blob) => blob.pathname);
  const prefixes = collectFolderPrefixesFromKeys(keys);
  return folderRecordsFromPrefixes(prefixes);
}

export async function createVercelBlobFolder(parentId: string | undefined, name: string): Promise<{ id: string; name: string }> {
  const segment = sanitizeFolderSegment(name);
  const parent = parentId ? normalizeFolderPrefix(parentId) : "";
  const id = parent + segment + "/";
  const key = id + ".keep";
  await getVercelBlobStorage().uploadFile(key, Buffer.alloc(0), { contentType: "application/octet-stream" });
  return { id, name: segment };
}

export async function deleteVercelBlobFolderRecursive(folderId: string): Promise<void> {
  const normalized = normalizeFolderPrefix(folderId);
  const keys = (await listAllBlobs(normalized)).map((blob) => blob.pathname);
  const batchSize = 1000;
  for (let i = 0; i < keys.length; i += batchSize) {
    await ${del}(keys.slice(i, i + batchSize));
  }
}
`;

export default writeVercelBlobFolders;
