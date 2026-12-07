import { code } from "ts-poet";

export const writeMinioFolders = () => code`
import { getMinioClient, getMinioStorage } from "./storage";
import { getMinioConfig } from "./config";
import { PartialDeletionError, StorageRequestError } from "./errors";
import {
  deletableFolderPrefix,
  normalizeFolderPrefix,
  sanitizeFolderSegment,
  collectFolderPrefixesFromKeys,
  folderRecordsFromPrefixes,
} from "./paths";

export async function listMinioFoldersFlat(): Promise<Storage.FolderRecord[]> {
  const bucket = getMinioConfig().bucket;
  const keys: string[] = [];
  const stream = getMinioClient().listObjectsV2(bucket, "", true);
  await new Promise<void>((resolve, reject) => {
    stream.on("data", (obj) => {
      if ("name" in obj && obj.name) keys.push(obj.name);
    });
    stream.on("end", () => resolve());
    stream.on("error", reject);
  });
  const prefixes = collectFolderPrefixesFromKeys(keys);
  return folderRecordsFromPrefixes(prefixes);
}

export async function createMinioFolder(parentId: string | undefined, name: string): Promise<{ id: string; name: string }> {
  const segment = sanitizeFolderSegment(name);
  const parent = parentId ? normalizeFolderPrefix(parentId) : "";
  const id = parent + segment + "/";
  const key = id + ".keep";
  await getMinioStorage().uploadFile(key, Buffer.alloc(0), { contentType: "application/octet-stream" });
  return { id, name: segment };
}

export async function deleteMinioFolderRecursive(folderId: string): Promise<void> {
  const client = getMinioClient();
  const bucket = getMinioConfig().bucket;
  // Never the empty prefix, which would match every object in the bucket.
  const normalized = deletableFolderPrefix(folderId);
  if (!normalized) throw new StorageRequestError("The storage root can't be deleted: choose a folder");
  const objects: string[] = [];
  const stream = client.listObjectsV2(bucket, normalized, true);
  await new Promise<void>((resolve, reject) => {
    stream.on("data", (obj) => {
      if ("name" in obj && obj.name) objects.push(obj.name);
    });
    stream.on("end", () => resolve());
    stream.on("error", reject);
  });
  if (objects.length === 0) return;

  // removeObjects() reports the objects it couldn't delete in its result rather than throwing, so
  // each batch's result is checked; a batch that throws leaves all of its objects. Every batch is
  // attempted, and what is left is reported.
  const batchSize = 1000;
  const remaining: string[] = [];
  let firstError: unknown;
  for (let i = 0; i < objects.length; i += batchSize) {
    const batch = objects.slice(i, i + batchSize);
    try {
      const results = await client.removeObjects(bucket, batch);
      for (const result of results ?? []) {
        if (result?.Error) remaining.push(result.Error.Key ?? "");
      }
    } catch (err) {
      remaining.push(...batch);
      firstError ??= err;
    }
  }
  if (remaining.length === 0) return;
  if (remaining.length === objects.length && firstError !== undefined) throw firstError;
  throw new PartialDeletionError(remaining.filter((key) => key !== ""));
}
`;

export default writeMinioFolders;
