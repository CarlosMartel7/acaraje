import { code } from "ts-poet";

// The panel URL of a stored file, built from its path. Safe to import from client components (it
// doesn't pull in the storage SDKs, unlike "@/lib/storage").
export const writeStorageFileUrl = () => code`
/**
 * Where the signed-in panel serves the file stored at \`key\`. The key is the file's stable
 * reference: store it, not a URL, and build the URL when it is needed.
 */
export function driveFileUrl(key: string, options: { download?: boolean } = {}): string {
  const params = new URLSearchParams({ key });
  if (options.download) params.set("download", "1");
  return \`/api/drive/file?\${params.toString()}\`;
}
`;

export default writeStorageFileUrl;
