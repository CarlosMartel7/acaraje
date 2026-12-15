// The storage providers a panel can be generated for, and the settings each one takes. Shared by
// acaraje-design.json, the init prompts and the generators, so a provider is added in one place.
export const STORAGE_PROVIDERS = ["minio", "gcs", "vercel-blob"] as const;
export type StorageProvider = (typeof STORAGE_PROVIDERS)[number];

// A Vercel Blob store is either private (every read needs the store's credentials, so the panel
// serves files to signed-in admins) or public (anyone with a file's URL can open it). Private is
// the default; public has to be chosen explicitly.
export const BLOB_ACCESS_MODES = ["private", "public"] as const;
export type BlobAccess = (typeof BLOB_ACCESS_MODES)[number];

export type StorageSettings =
  | { provider: "minio" }
  | { provider: "gcs" }
  | { provider: "vercel-blob"; access: BlobAccess };

// The human-readable name Drive and the prompts show for each provider.
export const STORAGE_LABELS: Record<StorageProvider, string> = {
  minio: "MinIO",
  gcs: "Google Cloud Storage",
  "vercel-blob": "Vercel Blob",
};

// The PascalCase word a provider's generated functions are named with (getMinioStorage,
// getVercelBlobStorage, ...).
const IDENTIFIERS: Record<StorageProvider, string> = {
  minio: "Minio",
  gcs: "Gcs",
  "vercel-blob": "VercelBlob",
};

export function storageIdentifier(provider: StorageProvider): string {
  return IDENTIFIERS[provider];
}
