import { code } from "ts-poet";
import { StorageSettings, storageIdentifier } from "../../../src/shared/storage";

// What the panel's storage can do, for the drive UI and for server features that depend on it
// (e.g. one that must refuse to store its data in a public store).
export const writeStorageInfo = (settings: StorageSettings) => {
  // MinIO and GCS buckets are reached only through the panel's server, so their files are private.
  const access = settings.provider === "vercel-blob" ? settings.access : "private";
  // Uploads go through the panel's server. On Vercel a function request body is capped at 4.5 MB,
  // multipart overhead included, so a Vercel Blob panel accepts files up to 4 MiB by default.
  const defaultLimit = settings.provider === "vercel-blob" ? String(4 * 1024 * 1024) : "null";
  const id = storageIdentifier(settings.provider);
  return code`
import { StorageConfigurationError } from "./errors";
import { get${id}Storage } from "./storage";

/**
 * The provider this panel was generated for and who can open its files: "private" files are only
 * served through the signed-in panel; "public" files also have direct URLs anyone can open.
 */
export const STORAGE_INFO: Pick<Storage.StorageInfo, "driver" | "access"> = { driver: "${settings.provider}", access: "${access}" };

/** The upload limit used when ACARAJE_UPLOAD_MAX_BYTES isn't set; null means none. */
export const DEFAULT_UPLOAD_LIMIT_BYTES: number | null = ${defaultLimit};

/**
 * Largest file Drive uploads accept, in bytes, or null for no limit. ACARAJE_UPLOAD_MAX_BYTES
 * overrides the default, e.g. for a self-hosted panel whose server accepts larger requests. A value
 * that isn't a positive whole number is refused rather than ignored.
 */
export function getUploadLimitBytes(): number | null {
  const raw = process.env.ACARAJE_UPLOAD_MAX_BYTES?.trim();
  if (!raw) return DEFAULT_UPLOAD_LIMIT_BYTES;
  const configured = Number(raw);
  if (!/^\\d+$/.test(raw) || !Number.isSafeInteger(configured) || configured <= 0) {
    throw new StorageConfigurationError(\`ACARAJE_UPLOAD_MAX_BYTES must be a positive whole number of bytes, got "\${raw}".\`);
  }
  return configured;
}

/** What /api/drive/storage-config reports. */
export function getStorageInfo(): Storage.StorageInfo {
  return { ...STORAGE_INFO, uploadLimitBytes: getUploadLimitBytes(), replaceSupported: get${id}Storage().supportsConditionalReplace() };
}

/** Whether the store keeps files private, for features that must not store data publicly. */
export function isPrivateStorage(): boolean {
  return STORAGE_INFO.access === "private";
}
`;
};

export default writeStorageInfo;
