import { code } from "ts-poet";
import { BlobAccess } from "../../../../src/shared/storage";

// The store's access mode is chosen when the panel is generated (acaraje-design.json's
// STORAGE.config.access) and baked in here. Credentials are not: the Vercel Blob SDK reads them
// from the server environment (BLOB_READ_WRITE_TOKEN), so pointing the panel at another store only
// takes an environment change and a restart.
export const writeVercelBlobConfig = (access: BlobAccess) => code`
export const VERCEL_BLOB_ACCESS: Storage.BlobAccess = "${access}";

export function getVercelBlobConfig(): Storage.VercelBlobConfig {
  return { access: VERCEL_BLOB_ACCESS };
}
`;

export default writeVercelBlobConfig;
