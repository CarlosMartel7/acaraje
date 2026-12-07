import { code } from "ts-poet";
import { StorageSettings } from "../../../src/shared/storage";

// What the panel's storage can do, for the drive UI and for server features that depend on it
// (e.g. one that must refuse to store its data in a public store).
export const writeStorageInfo = (settings: StorageSettings) => {
  // MinIO and GCS buckets are reached only through the panel's server, so their files are private.
  const access = settings.provider === "vercel-blob" ? settings.access : "private";
  return code`
/**
 * The provider this panel was generated for and who can open its files: "private" files are only
 * served through the signed-in panel; "public" files also have direct URLs anyone can open.
 */
export const STORAGE_INFO: Storage.StorageInfo = { driver: "${settings.provider}", access: "${access}" };

/** Whether the store keeps files private, for features that must not store data publicly. */
export function isPrivateStorage(): boolean {
  return STORAGE_INFO.access === "private";
}
`;
};

export default writeStorageInfo;
