import { code, imp } from "ts-poet";

const list = imp("list@@vercel/blob");

export const writeVercelBlobContents = () => code`
export async function listFolderContents(
  prefix: string,
): Promise<Storage.FolderContentsResult> {
  const normalizedPrefix = prefix.endsWith("/") ? prefix : prefix ? prefix + "/" : "";

  const folders: Storage.FolderEntry[] = [];
  const files: Storage.FileEntry[] = [];

  // Folded mode returns the objects directly in the folder and one entry per subfolder; the
  // listing is read page by page until the store reports no more results.
  let cursor: string | undefined;
  do {
    const page = await ${list}({ prefix: normalizedPrefix, mode: "folded", cursor });
    for (const fullId of page.folders) {
      const name = fullId.replace(/\\/$/, "").split("/").pop() ?? fullId;
      folders.push({ id: fullId, name });
    }
    for (const blob of page.blobs) {
      const name = blob.pathname.split("/").pop() ?? blob.pathname;
      if (!name || name === ".keep") continue;
      files.push({ key: blob.pathname, name, size: blob.size, lastModified: blob.uploadedAt });
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));

  return { folders, files };
}
`;

export default writeVercelBlobContents;
