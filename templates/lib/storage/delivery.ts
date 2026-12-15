import { code } from "ts-poet";
import { StorageProvider, storageIdentifier } from "../../../src/shared/storage";

// Serving stored files. Every file is referenced by its path; private files are only ever served
// through the signed-in panel, and public Vercel Blob files also have a direct URL derived from the
// same path. Neither carries a token, so references stay valid and safe to store.
export const writeStorageDelivery = (storage: StorageProvider) => {
  const id = storageIdentifier(storage);
  return code`
import { get${id}Storage } from "./storage";
import { StorageRequestError } from "./errors";
import { driveFileUrl } from "./file-url";
import { isReservedKey } from "./protected";

// Types a browser displays without running anything from the file in the panel's origin. Any other
// file, HTML and SVG above all, is sent as a download.
const INLINE_TYPES = [/^image\\/(png|jpeg|gif|webp|avif|bmp)$/, /^audio\\//, /^video\\//, /^application\\/pdf$/, /^text\\/plain$/];

/** Refuses what can't be a stored file's path: nothing, or a folder. */
export function assertFileKey(key: string | null | undefined): string {
  if (!key || !key.trim() || key.endsWith("/")) throw new StorageRequestError("Missing or invalid file key");
  return key;
}

function contentDisposition(kind: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\\x20-\\x7e]|["\\\\]/g, "_");
  return \`\${kind}; filename="\${ascii}"; filename*=UTF-8''\${encodeURIComponent(name)}\`;
}

/**
 * The response serving the file at \`key\`, or a 404 response when there is none. The caller
 * checks the session first. With \`download\`, or for a type that isn't safe to display, the
 * browser saves the file instead of opening it.
 */
export async function serveDriveFile(key: string, options: { download?: boolean } = {}): Promise<Response> {
  if (isReservedKey(key)) return Response.json({ error: "File not found" }, { status: 404 });
  const file = await get${id}Storage().openFile(assertFileKey(key));
  if (!file) return Response.json({ error: "File not found" }, { status: 404 });

  const name = key.split("/").pop() || key;
  const inline = !options.download && INLINE_TYPES.some((type) => type.test(file.contentType.toLowerCase()));
  return new Response(file.body, {
    headers: {
      "Content-Type": file.contentType,
      ...(file.size !== null ? { "Content-Length": String(file.size) } : {}),
      "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", name),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      ETag: \`"\${file.version.replace(/"/g, "")}"\`,
      "Last-Modified": file.lastModified.toUTCString(),
    },
  });
}

/**
 * The headers \`serveDriveFile\` would send for the file at \`key\`, without its content (HEAD), or
 * a 404 when there is none. Reads only the file's metadata, so a record form can show whether a
 * referenced file exists, and its type and size, without downloading it.
 */
export async function describeDriveFile(key: string): Promise<Response> {
  if (isReservedKey(key)) return new Response(null, { status: 404 });
  const info = await get${id}Storage().fileInfo(assertFileKey(key));
  if (!info) return new Response(null, { status: 404 });
  return new Response(null, {
    headers: {
      "Content-Type": info.contentType,
      "Content-Length": String(info.size),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      ETag: \`"\${info.version.replace(/"/g, "")}"\`,
      "Last-Modified": info.lastModified.toUTCString(),
    },
  });
}

/**
 * Where to open the file at \`key\`: its direct URL on a public store, otherwise the panel route,
 * which requires a signed-in session. Resolved from the path on each call, never stored.
 */
export async function resolveFileUrl(key: string): Promise<string> {
  if (isReservedKey(key)) throw new StorageRequestError("File not found");
  return (await get${id}Storage().publicUrl(assertFileKey(key))) ?? driveFileUrl(key);
}
`;
};

export default writeStorageDelivery;
