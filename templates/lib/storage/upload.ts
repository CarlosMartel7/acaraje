import { code } from "ts-poet";
import { StorageProvider, storageIdentifier } from "../../../src/shared/storage";

// The one upload entry point the drive routes use, for every provider. A path that already holds a
// file is never overwritten by accident: the upload comes back as a conflict describing that file,
// and only a second upload naming the version the admin reviewed replaces it.
export const writeStorageUpload = (storage: StorageProvider) => {
  const id = storageIdentifier(storage);
  return code`
import { get${id}Storage } from "./storage";
import { getUploadLimitBytes } from "./info";
import { normalizeFolderPrefix, sanitizeObjectName } from "./paths";
import { FileTooLargeError, ReplaceUnsupportedError, StorageConflictError, StorageRequestError } from "./errors";

export interface DriveUpload {
  file: File;
  folderId: string;
  /** The file name to store, defaulting to the uploaded file's own name. */
  displayName?: string;
  /** The version of the existing file the admin reviewed and chose to replace. */
  replaceVersion?: string;
}

export type DriveUploadResult = Storage.UploadResult;

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return \`\${Math.ceil(bytes / 1024)} KB\`;
  return \`\${(bytes / (1024 * 1024)).toFixed(1).replace(/\\.0$/, "")} MB\`;
}

/**
 * Stores an uploaded file at \`<folder>/<name>\`. Without \`replaceVersion\` the path must be free;
 * with it, the file there must still be at that version. Otherwise nothing is written and the
 * result is a conflict carrying the file that is there now, for the admin to review again.
 */
export async function uploadDriveFile({ file, folderId, displayName, replaceVersion }: DriveUpload): Promise<DriveUploadResult> {
  if (!folderId.trim()) throw new StorageRequestError("No folderId provided");
  const name = displayName?.trim() || file.name;

  const limit = getUploadLimitBytes();
  if (limit !== null && file.size > limit) {
    throw new FileTooLargeError(
      \`"\${name}" is \${formatBytes(file.size)}, more than the \${formatBytes(limit)} upload limit. Upload a smaller file, or raise ACARAJE_UPLOAD_MAX_BYTES if the panel's server accepts larger requests.\`,
    );
  }

  const storage = get${id}Storage();
  if (replaceVersion && !storage.supportsConditionalReplace()) throw new ReplaceUnsupportedError();

  const key = normalizeFolderPrefix(folderId) + sanitizeObjectName(name);
  const contentType = file.type || "application/octet-stream";
  const body = Buffer.from(await file.arrayBuffer());

  const write = (ifVersion: string | null) => storage.writeFile(key, body, { contentType, ifVersion });
  let written: Storage.FileVersion;
  try {
    written = await write(replaceVersion ?? null);
  } catch (err) {
    if (!(err instanceof StorageConflictError)) throw err;
    // The reviewed file was deleted in the meantime: the path is free, so nothing is lost by
    // storing the upload there.
    if (err.current === null && replaceVersion) {
      try {
        written = await write(null);
      } catch (retryErr) {
        if (retryErr instanceof StorageConflictError && retryErr.current) return conflict(key, retryErr.current, true);
        throw retryErr;
      }
    } else if (err.current) {
      return conflict(key, err.current, replaceVersion !== undefined);
    } else {
      throw err;
    }
  }

  return {
    status: "uploaded",
    file: { id: key, name, mimeType: contentType, size: String(body.length), version: written.version },
  };
}

function conflict(key: string, current: Storage.FileVersion, reviewed: boolean): DriveUploadResult {
  const name = key.split("/").pop() ?? key;
  return {
    status: "conflict",
    message: reviewed
      ? \`"\${name}" changed after you reviewed it. Review the current file before replacing it.\`
      : \`A file named "\${name}" already exists in this folder.\`,
    conflict: { key, name, version: current.version, size: current.size, lastModified: current.lastModified.toISOString() },
  };
}
`;
};

export default writeStorageUpload;
