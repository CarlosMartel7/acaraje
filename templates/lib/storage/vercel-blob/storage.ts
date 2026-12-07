import { code, imp } from "ts-poet";

const put = imp("put@@vercel/blob");
const del = imp("del@@vercel/blob");
const head = imp("head@@vercel/blob");
const get = imp("get@@vercel/blob");
const list = imp("list@@vercel/blob");
const Readable = imp("t:Readable@stream");

export const writeVercelBlobStorage = () => code`
import { getVercelBlobConfig } from "./config";

let blobImpl: VercelBlobStorage | null = null;

/** Every object in the store under \`prefix\`, following the listing cursor page by page. */
export async function listAllBlobs(prefix = ""): Promise<{ pathname: string; size: number; uploadedAt: Date }[]> {
  const blobs: { pathname: string; size: number; uploadedAt: Date }[] = [];
  let cursor: string | undefined;
  do {
    const page = await ${list}({ prefix, cursor });
    for (const blob of page.blobs) {
      blobs.push({ pathname: blob.pathname, size: blob.size, uploadedAt: blob.uploadedAt });
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return blobs;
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
    await ${put}(key, body, {
      access: this.access,
      contentType: options?.contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
    });
  }

  async downloadFile(key: string): Promise<Buffer> {
    // head() returns the object's URL on whichever store the environment points at (hosted Blob or
    // the local emulator); get() by pathname would always build a hosted URL.
    const meta = await ${head}(key);
    const result = await ${get}(meta.url, { access: this.access, useCache: false });
    if (!result || result.statusCode !== 200) throw new Error(\`File not found: \${key}\`);
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  }

  async deleteFile(key: string): Promise<void> {
    await ${del}(key);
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
