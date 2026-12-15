import { code } from "ts-poet";

export const writeMinioFolders = () => code`
import { getMinioClient, getMinioStorage } from "./storage";
import { getMinioConfig } from "./config";
import { PartialDeletionError, StorageRequestError } from "./errors";
import { assertWritableKey, overlapsReservedFolder } from "./protected";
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
  return folderRecordsFromPrefixes(prefixes).filter((folder) => !overlapsReservedFolder(folder.id));
}

export async function createMinioFolder(parentId: string | undefined, name: string): Promise<{ id: string; name: string }> {
  const segment = sanitizeFolderSegment(name);
  const parent = parentId ? normalizeFolderPrefix(parentId) : "";
  const id = parent + segment + "/";
  const key = id + ".keep";
  assertWritableKey(key);
  await getMinioStorage().uploadFile(key, Buffer.alloc(0), { contentType: "application/octet-stream" });
  return { id, name: segment };
}

export async function deleteMinioFolderRecursive(folderId: string): Promise<void> {
  const client = getMinioClient();
  const bucket = getMinioConfig().bucket;
  // Never the empty prefix, which would match every object in the bucket.
  const normalized = deletableFolderPrefix(folderId);
  if (!normalized) throw new StorageRequestError("The storage root can't be deleted: choose a folder");
  if (overlapsReservedFolder(folderId)) throw new StorageRequestError("The reserved preset namespace can't be changed or deleted from Drive");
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
      const failures = (await client.removeObjects(bucket, batch)) ?? [];
      const keys = failures.map(failedKey).filter((key): key is string | null => key !== undefined);
      // A failure that doesn't name its object could be any of the batch's.
      remaining.push(...(keys.includes(null) ? batch : (keys as string[])));
    } catch (err) {
      remaining.push(...batch);
      firstError ??= err;
    }
  }
  if (remaining.length === 0) return;
  if (remaining.length === objects.length && firstError !== undefined) throw firstError;
  throw new PartialDeletionError([...new Set(remaining)]);
}

/**
 * The object a removeObjects() result entry failed to delete: its key, null when the entry reports
 * a failure without one, or undefined when it reports none. minio 8 returns each S3 <Error> element
 * itself ({ Code, Message, Key }), although its published type wraps it in { Error }; both are read.
 */
function failedKey(entry: unknown): string | null | undefined {
  if (!entry || typeof entry !== "object") return undefined;
  const failure = ("Error" in entry ? (entry as { Error?: unknown }).Error : entry) as { Code?: unknown; Key?: unknown } | undefined;
  if (!failure || typeof failure !== "object" || (failure.Code === undefined && failure.Key === undefined)) return undefined;
  return typeof failure.Key === "string" && failure.Key !== "" ? failure.Key : null;
}
`;

export default writeMinioFolders;
