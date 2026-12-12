import { code, imp } from "ts-poet";

const put = imp("put@@vercel/blob");
const del = imp("del@@vercel/blob");
const head = imp("head@@vercel/blob");
const get = imp("get@@vercel/blob");
const list = imp("list@@vercel/blob");
const BlobError = imp("BlobError@@vercel/blob");
const BlobAccessError = imp("BlobAccessError@@vercel/blob");
const BlobStoreNotFoundError = imp("BlobStoreNotFoundError@@vercel/blob");
const BlobStoreSuspendedError = imp("BlobStoreSuspendedError@@vercel/blob");
const BlobRequestAbortedError = imp("BlobRequestAbortedError@@vercel/blob");
const BlobServiceNotAvailable = imp("BlobServiceNotAvailable@@vercel/blob");
const BlobNotFoundError = imp("BlobNotFoundError@@vercel/blob");
const BlobPreconditionFailedError = imp("BlobPreconditionFailedError@@vercel/blob");
const Readable = imp("t:Readable@stream");

export const writeVercelBlobStorage = () => code`
import { getVercelBlobConfig } from "./config";
import { ReplaceUnsupportedError, StorageConfigurationError, StorageConflictError, StorageUnavailableError } from "./errors";

let blobImpl: VercelBlobStorage | null = null;

/** How long one call to the store may take. The SDK retries network failures with growing
 *  delays, which would otherwise keep a request to an unreachable store waiting for minutes. */
export const BLOB_REQUEST_TIMEOUT_MS = 10_000;
export const BLOB_UPLOAD_TIMEOUT_MS = 5 * 60_000;

const UNREACHABLE =
  "Can't reach the Vercel Blob store. If you use the local emulator, start it with \`docker compose up -d vercel-blob\` (VERCEL_BLOB_API_URL in .env points at it).";

/** Runs one call to the store with a time limit, and turns the SDK's failures into storage errors
 *  that say what to fix. Errors that aren't about access to the store pass through unchanged. */
export async function blobRequest<T>(run: (abortSignal: AbortSignal) => Promise<T>, timeoutMs = BLOB_REQUEST_TIMEOUT_MS): Promise<T> {
  // A plain abort(), not AbortSignal.timeout(): the SDK stops retrying only on an "AbortError",
  // and keeps retrying the "TimeoutError" a timeout signal raises.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } catch (err) {
    throw describeBlobError(err);
  } finally {
    clearTimeout(timer);
  }
}

function describeBlobError(err: unknown): unknown {
  if (err instanceof ${BlobAccessError}) {
    return new StorageConfigurationError("Vercel Blob rejected the panel's credentials: check BLOB_READ_WRITE_TOKEN in the server environment.");
  }
  if (err instanceof ${BlobStoreNotFoundError}) {
    return new StorageConfigurationError("The Vercel Blob store doesn't exist: check that BLOB_READ_WRITE_TOKEN belongs to an existing store.");
  }
  if (err instanceof ${BlobStoreSuspendedError}) {
    return new StorageConfigurationError("The Vercel Blob store is suspended.");
  }
  if (err instanceof ${BlobRequestAbortedError} || err instanceof ${BlobServiceNotAvailable}) {
    return new StorageUnavailableError(UNREACHABLE);
  }
  if (err instanceof ${BlobError} && /No (blob credentials|read-write token) found/.test(err.message)) {
    return new StorageConfigurationError("Vercel Blob isn't configured: set BLOB_READ_WRITE_TOKEN in the server environment and restart the panel.");
  }
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError" || /fetch failed|ECONNREFUSED|ENOTFOUND/.test(err.message))) {
    return new StorageUnavailableError(UNREACHABLE);
  }
  return err;
}

export interface BlobListing {
  pathname: string;
  size: number;
  uploadedAt: Date;
}

/** Every object in the store under \`prefix\`, following the listing cursor page by page. */
export async function listAllBlobs(prefix = ""): Promise<BlobListing[]> {
  const blobs: BlobListing[] = [];
  let cursor: string | undefined;
  do {
    const page = await blobRequest((abortSignal) => ${list}({ prefix, cursor, abortSignal }));
    for (const blob of page.blobs) {
      blobs.push({ pathname: blob.pathname, size: blob.size, uploadedAt: blob.uploadedAt });
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return blobs;
}

/** Deletes up to 1000 objects in one request. */
export async function deleteBlobs(pathnames: string[]): Promise<void> {
  await blobRequest((abortSignal) => ${del}(pathnames, { abortSignal }));
}

export class VercelBlobStorage implements Storage.ObjectStorage {
  constructor(private readonly access: Storage.BlobAccess) { }

  /** A Blob store is created in the Vercel dashboard (or by the local emulator): there is no
   *  bucket to create, so this never contacts the store. */
  async ensureBucket(): Promise<void> { }

  async uploadFile(
    key: string,
    data: Buffer | Uint8Array | ${Readable},
    options?: { contentType?: string; size?: number },
  ): Promise<void> {
    const body = data instanceof Uint8Array && !Buffer.isBuffer(data)
      ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
      : data;
    // The object keeps the exact path it was given (no random suffix), so references to it stay
    // stable when it is overwritten.
    await blobRequest(
      (abortSignal) =>
        ${put}(key, body, {
          access: this.access,
          contentType: options?.contentType,
          addRandomSuffix: false,
          allowOverwrite: true,
          abortSignal,
        }),
      BLOB_UPLOAD_TIMEOUT_MS,
    );
  }

  async downloadFile(key: string): Promise<Buffer> {
    // head() returns the object's URL on whichever store the environment points at (hosted Blob or
    // the local emulator); get() by pathname would always build a hosted URL.
    const meta = await blobRequest((abortSignal) => ${head}(key, { abortSignal }));
    const result = await blobRequest((abortSignal) => ${get}(meta.url, { access: this.access, useCache: false, abortSignal }));
    if (!result || result.statusCode !== 200) throw new Error(\`File not found: \${key}\`);
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  }

  async deleteFile(key: string): Promise<void> {
    await deleteBlobs([key]);
  }

  async statFile(key: string): Promise<Storage.FileVersion | null> {
    try {
      const meta = await blobRequest((abortSignal) => ${head}(key, { abortSignal }));
      return { version: meta.etag, size: meta.size, lastModified: meta.uploadedAt };
    } catch (err) {
      if (err instanceof ${BlobNotFoundError}) return null;
      throw err;
    }
  }

  async fileInfo(key: string): Promise<Storage.StoredFileInfo | null> {
    try {
      const meta = await blobRequest((abortSignal) => ${head}(key, { abortSignal }));
      return { version: meta.etag, size: meta.size, lastModified: meta.uploadedAt, contentType: meta.contentType || "application/octet-stream" };
    } catch (err) {
      if (err instanceof ${BlobNotFoundError}) return null;
      throw err;
    }
  }

  async openFile(key: string): Promise<Storage.OpenedFile | null> {
    let meta;
    try {
      meta = await blobRequest((abortSignal) => ${head}(key, { abortSignal }));
    } catch (err) {
      if (err instanceof ${BlobNotFoundError}) return null;
      throw err;
    }
    // The time limit covers getting the response; the body then streams for as long as it takes.
    const result = await blobRequest((abortSignal) => ${get}(meta.url, { access: this.access, useCache: false, abortSignal }));
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    // The SDK reports size 0 when the response has no Content-Length (the emulator streams
    // without one), so the size comes from head() when both calls saw the same version.
    const sameVersion = !result.blob.etag || result.blob.etag === meta.etag;
    return {
      body: result.stream,
      size: sameVersion ? meta.size : result.blob.size || null,
      contentType: result.blob.contentType || meta.contentType || "application/octet-stream",
      version: result.blob.etag || meta.etag,
      lastModified: meta.uploadedAt,
    };
  }

  /** A public store's file URL: stable for the file's path, with no credentials in it. Private
   *  stores have none; their files are served by the panel. */
  async publicUrl(key: string): Promise<string | null> {
    if (this.access !== "public") return null;
    try {
      return (await blobRequest((abortSignal) => ${head}(key, { abortSignal }))).url;
    } catch (err) {
      if (err instanceof ${BlobNotFoundError}) return null;
      throw err;
    }
  }

  /**
   * Hosted Blob refuses a write whose ifMatch is stale. A store reached through VERCEL_BLOB_API_URL,
   * such as the local emulator, may not: the emulator ignores ifMatch, and checking the version
   * first would leave a gap in which another write is overwritten. Replacing is refused there.
   */
  supportsConditionalReplace(): boolean {
    return !process.env.VERCEL_BLOB_API_URL;
  }

  async writeFile(key: string, data: Buffer, options: { contentType?: string; ifVersion: string | null }): Promise<Storage.FileVersion> {
    // allowOverwrite: false refuses a taken path (on the emulator too); ifMatch refuses another
    // version, on stores that enforce it.
    if (options.ifVersion !== null && !this.supportsConditionalReplace()) {
      throw new ReplaceUnsupportedError(
        "The local Vercel Blob emulator can't replace a file safely: rename the upload, or delete the existing file first. Hosted Blob stores support replacing.",
      );
    }
    // A taken path is answered without attempting the write. The emulator refuses that write with
    // "unknown_error", which the SDK retries with backoff for minutes. This check only saves the
    // attempt: allowOverwrite: false is what guarantees nothing is overwritten.
    if (options.ifVersion === null) {
      const current = await this.statFile(key);
      if (current) throw new StorageConflictError(current);
    }
    try {
      const result = await blobRequest(
        (abortSignal) =>
          ${put}(key, data, {
            access: this.access,
            contentType: options.contentType,
            addRandomSuffix: false,
            ...(options.ifVersion === null ? { allowOverwrite: false } : { allowOverwrite: true, ifMatch: options.ifVersion }),
            abortSignal,
          }),
        BLOB_UPLOAD_TIMEOUT_MS,
      );
      return { version: result.etag, size: data.length, lastModified: new Date() };
    } catch (err) {
      if (err instanceof ${BlobPreconditionFailedError}) throw new StorageConflictError(await this.statFile(key));
      // A taken path isn't reported with an error of its own: if the write failed and a file is
      // there now, it is a conflict.
      if (options.ifVersion === null && err instanceof ${BlobError}) {
        const now = await this.statFile(key);
        if (now) throw new StorageConflictError(now);
      }
      throw err;
    }
  }

  async listFiles(prefix = ""): Promise<Storage.StorageFileEntry[]> {
    const blobs = await listAllBlobs(prefix);
    return blobs.map((blob) => ({ key: blob.pathname, size: blob.size, lastModified: blob.uploadedAt }));
  }
}

export function getVercelBlobStorage(): VercelBlobStorage {
  if (!blobImpl) {
    blobImpl = new VercelBlobStorage(getVercelBlobConfig().access);
  }
  return blobImpl;
}

/** Nothing to prepare: the store already exists. Kept so every provider exposes the same startup hook. */
export async function ensureVercelBlobStoreReady(): Promise<void> {
  await getVercelBlobStorage().ensureBucket();
}
`;

export default writeVercelBlobStorage;
