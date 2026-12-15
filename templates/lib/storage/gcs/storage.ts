import { code, imp } from "ts-poet";

const GcsStorageClient = imp("Storage:GcsStorageClient@@google-cloud/storage");
const Readable = imp("t:Readable@stream");
const NodeReadable = imp("Readable:NodeReadable@stream");

export const writeGcsStorage = () => code`
import { getGcsConfig } from "./config";
import { StorageConflictError } from "./errors";

let client: ${GcsStorageClient} | null = null;
let gcsImpl: GcsStorage | null = null;

export function getGcsClient(): ${GcsStorageClient} {
  if (!client) {
    const c = getGcsConfig();
    client = new ${GcsStorageClient}({
      projectId: c.projectId || undefined,
      ...(c.apiEndpoint ? { apiEndpoint: c.apiEndpoint } : {}),
    });
  }
  return client;
}

async function streamToBuffer(stream: ${Readable}): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export class GcsStorage implements Storage.ObjectStorage {
  constructor(private readonly bucket: string) { }

  async ensureBucket(): Promise<void> {
    const cli = getGcsClient();
    const [exists] = await cli.bucket(this.bucket).exists();
    if (!exists) await cli.createBucket(this.bucket);
  }

  async uploadFile(
    key: string,
    data: Buffer | Uint8Array | ${Readable},
    options?: { contentType?: string; size?: number },
  ): Promise<void> {
    // The GCS SDK's .save() takes a Buffer/string, not a stream, so a Readable is buffered in
    // memory first — fine for admin-panel-sized uploads, not ideal for very large files.
    const buffer = Buffer.isBuffer(data)
      ? data
      : data instanceof Uint8Array
        ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
        : await streamToBuffer(data);

    const file = getGcsClient().bucket(this.bucket).file(key);
    await file.save(buffer, {
      contentType: options?.contentType,
      resumable: false,
    });
  }

  async downloadFile(key: string): Promise<Buffer> {
    const [buffer] = await getGcsClient().bucket(this.bucket).file(key).download();
    return buffer;
  }

  async deleteFile(key: string): Promise<void> {
    await getGcsClient().bucket(this.bucket).file(key).delete({ ignoreNotFound: true });
  }

  async statFile(key: string): Promise<Storage.FileVersion | null> {
    try {
      const [metadata] = await getGcsClient().bucket(this.bucket).file(key).getMetadata();
      return {
        version: String(metadata.generation),
        size: Number(metadata.size ?? 0),
        lastModified: new Date(metadata.updated ?? Date.now()),
      };
    } catch (err) {
      if ((err as { code?: number }).code === 404) return null;
      throw err;
    }
  }

  async fileInfo(key: string): Promise<Storage.StoredFileInfo | null> {
    try {
      const [metadata] = await getGcsClient().bucket(this.bucket).file(key).getMetadata();
      return {
        version: String(metadata.generation),
        size: Number(metadata.size ?? 0),
        lastModified: new Date(metadata.updated ?? Date.now()),
        contentType: metadata.contentType ?? "application/octet-stream",
      };
    } catch (err) {
      if ((err as { code?: number }).code === 404) return null;
      throw err;
    }
  }

  async openFile(key: string): Promise<Storage.OpenedFile | null> {
    let metadata;
    try {
      [metadata] = await getGcsClient().bucket(this.bucket).file(key).getMetadata();
    } catch (err) {
      if ((err as { code?: number }).code === 404) return null;
      throw err;
    }
    // Pinned to the generation just read, so the headers always describe the bytes served.
    const stream = getGcsClient().bucket(this.bucket).file(key, { generation: metadata.generation }).createReadStream();
    return {
      body: ${NodeReadable}.toWeb(stream) as ReadableStream<Uint8Array>,
      size: Number(metadata.size ?? 0),
      contentType: metadata.contentType ?? "application/octet-stream",
      version: String(metadata.generation),
      lastModified: new Date(metadata.updated ?? Date.now()),
    };
  }

  /** The bucket is reached only through the panel's server, so there are no direct URLs. */
  async publicUrl(_key: string): Promise<string | null> {
    return null;
  }

  /** The store refuses a stale write itself (ifGenerationMatch). */
  supportsConditionalReplace(): boolean {
    return true;
  }

  async writeFile(key: string, data: Buffer, options: { contentType?: string; ifVersion: string | null }): Promise<Storage.FileVersion> {
    // GCS stores the object only if its generation still matches, atomically; generation 0 means
    // "no object at this path".
    const file = getGcsClient().bucket(this.bucket).file(key);
    try {
      await file.save(data, {
        contentType: options.contentType,
        resumable: false,
        preconditionOpts: { ifGenerationMatch: options.ifVersion ?? 0 },
      });
    } catch (err) {
      if ((err as { code?: number }).code === 412) throw new StorageConflictError(await this.statFile(key));
      throw err;
    }
    return {
      version: String(file.metadata.generation),
      size: data.length,
      lastModified: new Date(file.metadata.updated ?? Date.now()),
    };
  }

  async listFiles(prefix = ""): Promise<Storage.StorageFileEntry[]> {
    const [files] = await getGcsClient().bucket(this.bucket).getFiles({ prefix });
    return files.map((f) => ({
      key: f.name,
      size: Number(f.metadata.size ?? 0),
      lastModified: new Date(f.metadata.updated ?? Date.now()),
    }));
  }
}

export function getGcsStorage(): GcsStorage {
  if (!gcsImpl) {
    gcsImpl = new GcsStorage(getGcsConfig().bucket);
  }
  return gcsImpl;
}

/** Ensure default bucket exists on startup. */
export async function ensureGcsBucketReady(): Promise<void> {
  await getGcsStorage().ensureBucket();
}
`;

export default writeGcsStorage;
