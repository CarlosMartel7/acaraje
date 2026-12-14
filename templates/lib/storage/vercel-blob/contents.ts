import { code, imp } from "ts-poet";

const list = imp("list@@vercel/blob");

export const writeVercelBlobContents = () => code`
import { blobRequest } from "./storage";
import { VERCEL_BLOB_ACCESS } from "./config";
import { isReservedKey, overlapsReservedFolder } from "./protected";

export async function listFolderContents(
  prefix: string,
): Promise<Storage.FolderContentsResult> {
  const normalizedPrefix = prefix.endsWith("/") ? prefix : prefix ? prefix + "/" : "";

  const folders: Storage.FolderEntry[] = [];
  const files: Storage.FileEntry[] = [];

  // Folded mode returns the objects directly in the folder and one entry per subfolder. The store
  // answers in pages, which are followed until it reports no more results.
  let cursor: string | undefined;
  do {
    const page = await blobRequest((abortSignal) => ${list}({ prefix: normalizedPrefix, mode: "folded", cursor, abortSignal }));
    for (const fullId of page.folders) {
      if (overlapsReservedFolder(fullId)) continue;
      const name = fullId.replace(/\\/$/, "").split("/").pop() ?? fullId;
      folders.push({ id: fullId, name });
    }
    for (const blob of page.blobs) {
      const name = blob.pathname.split("/").pop() ?? blob.pathname;
      // ".keep" only marks an empty folder as existing; it isn't one of the folder's files.
      if (!name || name === ".keep" || isReservedKey(blob.pathname)) continue;
      files.push({
        key: blob.pathname,
        name,
        size: blob.size,
        lastModified: blob.uploadedAt,
        // A public file's URL is derived from its path (no random suffix), so it stays the same
        // when the file is replaced. Private URLs need credentials and are never handed out.
        ...(VERCEL_BLOB_ACCESS === "public" ? { publicUrl: blob.url } : {}),
      });
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));

  return { folders, files };
}
`;

export default writeVercelBlobContents;
