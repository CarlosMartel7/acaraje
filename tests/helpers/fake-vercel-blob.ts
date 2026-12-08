import * as realBlob from "@vercel/blob";

type StoredBlob = { body: Buffer; contentType: string; etag: string; uploadedAt: Date };

export type FakeBlobStore = ReturnType<typeof fakeVercelBlob>;

/**
 * An in-memory stand-in for the "@vercel/blob" SDK, covering the calls the generated Vercel Blob
 * storage code makes, with the SDK's real error classes. Listing is paged `pageSize` objects at a
 * time, so cursor handling is exercised. `fail` makes chosen calls throw.
 */
export function fakeVercelBlob(options: { pageSize?: number; enforceIfMatch?: boolean; takenPathError?: "unknown" | "exists" } = {}) {
  const pageSize = options.pageSize ?? 1000;
  // The local emulator ignores ifMatch; hosted Blob enforces it.
  const enforceIfMatch = options.enforceIfMatch ?? true;
  const objects = new Map<string, StoredBlob>();
  const calls: { op: string; arg: unknown }[] = [];
  let version = 0;
  let failure: ((op: string, arg: unknown) => unknown) | null = null;

  const check = (op: string, arg: unknown) => {
    calls.push({ op, arg });
    const err = failure?.(op, arg);
    if (err) throw err;
  };
  const url = (pathname: string) => `http://blob.test/${pathname}`;

  const sdk = {
    ...realBlob,
    async put(pathname: string, body: Buffer, opts: { allowOverwrite?: boolean; ifMatch?: string; contentType?: string }) {
      check("put", pathname);
      const existing = objects.get(pathname);
      // The emulator answers a taken path with "unknown_error", which the real SDK retries for
      // minutes (VERCEL_BLOB_RETRIES, default 10) before throwing BlobUnknownError.
      if (existing && !opts.allowOverwrite) {
        throw options.takenPathError === "unknown" ? new realBlob.BlobUnknownError() : new realBlob.BlobError("This blob already exists");
      }
      if (enforceIfMatch && opts.ifMatch !== undefined && existing?.etag !== opts.ifMatch) throw new realBlob.BlobPreconditionFailedError();
      const etag = `"v${++version}"`;
      objects.set(pathname, { body: Buffer.from(body), contentType: opts.contentType ?? "application/octet-stream", etag, uploadedAt: new Date(version * 1000) });
      return { url: url(pathname), downloadUrl: `${url(pathname)}?download=1`, pathname, contentType: opts.contentType ?? "", contentDisposition: "", etag };
    },
    async head(pathname: string) {
      check("head", pathname);
      const blob = objects.get(pathname);
      if (!blob) throw new realBlob.BlobNotFoundError();
      return { url: url(pathname), downloadUrl: `${url(pathname)}?download=1`, pathname, size: blob.body.length, uploadedAt: blob.uploadedAt, contentType: blob.contentType, contentDisposition: "", cacheControl: "", etag: blob.etag };
    },
    async get(blobUrl: string) {
      check("get", blobUrl);
      const pathname = decodeURIComponent(new URL(blobUrl).pathname.slice(1));
      const blob = objects.get(pathname);
      if (!blob) return null;
      return { statusCode: 200, stream: new Response(new Uint8Array(blob.body)).body, headers: new Headers(), blob: { url: blobUrl, pathname, contentType: blob.contentType, size: 0, etag: blob.etag } }; // size 0: no Content-Length, like the emulator
    },
    async del(pathnames: string | string[]) {
      check("del", pathnames);
      for (const pathname of Array.isArray(pathnames) ? pathnames : [pathnames]) objects.delete(pathname);
    },
    async list(opts: { prefix?: string; cursor?: string; mode?: "folded" | "expanded"; limit?: number } = {}) {
      check("list", opts);
      const prefix = opts.prefix ?? "";
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      // Folded: one entry per direct child folder, objects directly under the prefix.
      const entries: { kind: "blob" | "folder"; key: string }[] = [];
      const seen = new Set<string>();
      for (const key of keys) {
        const rest = key.slice(prefix.length);
        if (opts.mode === "folded" && rest.includes("/")) {
          const folder = prefix + rest.slice(0, rest.indexOf("/") + 1);
          if (!seen.has(folder)) entries.push({ kind: "folder", key: folder });
          seen.add(folder);
        } else {
          entries.push({ kind: "blob", key });
        }
      }
      const start = opts.cursor ? Number(opts.cursor) : 0;
      const page = entries.slice(start, start + pageSize);
      const hasMore = start + pageSize < entries.length;
      const blobs = page
        .filter((entry) => entry.kind === "blob")
        .map(({ key }) => ({ url: url(key), downloadUrl: url(key), pathname: key, size: objects.get(key)!.body.length, uploadedAt: objects.get(key)!.uploadedAt, etag: objects.get(key)!.etag }));
      const folders = page.filter((entry) => entry.kind === "folder").map((entry) => entry.key);
      return { blobs, folders, hasMore, cursor: hasMore ? String(start + pageSize) : undefined };
    },
  };

  return {
    sdk,
    objects,
    calls,
    seed(...pathnames: string[]) {
      for (const pathname of pathnames) objects.set(pathname, { body: Buffer.from(pathname), contentType: "text/plain", etag: `"v${++version}"`, uploadedAt: new Date(version * 1000) });
    },
    /** Changes a stored file as another writer would, giving it a new version. */
    overwrite(pathname: string, body: string) {
      objects.set(pathname, { body: Buffer.from(body), contentType: "text/plain", etag: `"v${++version}"`, uploadedAt: new Date(version * 1000) });
    },
    /** Runs `hook` once, just before the next call of `op` is handled. */
    before(op: string, hook: () => void) {
      const previous = failure;
      failure = (calledOp, arg) => {
        if (calledOp === op) {
          failure = previous;
          hook();
        }
        return previous?.(calledOp, arg) ?? null;
      };
    },
    /** Makes every call for which `select` returns an error throw it; null clears it. */
    fail(select: ((op: string, arg: unknown) => unknown) | null) {
      failure = select;
    },
  };
}
