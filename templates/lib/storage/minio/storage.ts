import { code, imp } from "ts-poet";

const Minio = imp("Minio*minio");
const Readable = imp("t:Readable@stream");
const ReadableStream = imp("Readable:NodeReadable@stream");

export const writeMinioStorage = () => code`
import { getMinioConfig } from "./config";
import { StorageConflictError } from "./errors";

let client: ${Minio}.Client | null = null;
let minioImpl: MinioStorage | null = null;

export function getMinioClient(): ${Minio}.Client {
  if (!client) {
    const c = getMinioConfig();
    client = new ${Minio}.Client({
      endPoint: c.endPoint,
      port: c.port,
      useSSL: c.useSSL,
      accessKey: c.accessKey,
      secretKey: c.secretKey,
    });
  }
  return client;
}

export class MinioStorage implements Storage.ObjectStorage {
  constructor(private readonly bucket: string) { }

  async ensureBucket(): Promise<void> {
    const cli = getMinioClient();
    const exists = await cli.bucketExists(this.bucket);
    if (!exists) await cli.makeBucket(this.bucket, "");
  }

  async uploadFile(
    key: string,
    data: Buffer | Uint8Array | ${Readable},
    options?: { contentType?: string; size?: number },
  ): Promise<void> {
    const cli = getMinioClient();
    const meta: Record<string, string> = {};
    if (options?.contentType) meta["Content-Type"] = options.contentType;

    if (Buffer.isBuffer(data)) {
      await cli.putObject(this.bucket, key, data, data.length, meta);
      return;
    }
    if (data instanceof Uint8Array) {
      const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      await cli.putObject(this.bucket, key, buf, buf.length, meta);
      return;
    }
    const size = options?.size;
    if (size == null) throw new Error("size is required when uploading a Readable stream");
    await cli.putObject(this.bucket, key, data, size, meta);
  }

  async downloadFile(key: string): Promise<Buffer> {
    const stream = await getMinioClient().getObject(this.bucket, key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async deleteFile(key: string): Promise<void> {
    await getMinioClient().removeObject(this.bucket, key);
  }

  async statFile(key: string): Promise<Storage.FileVersion | null> {
    try {
      const stat = await getMinioClient().statObject(this.bucket, key);
      return { version: stat.etag, size: stat.size, lastModified: stat.lastModified };
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "NotFound" || code === "NoSuchKey") return null;
      throw err;
    }
  }

  async fileInfo(key: string): Promise<Storage.StoredFileInfo | null> {
    try {
      const stat = await getMinioClient().statObject(this.bucket, key);
      const contentType = (stat.metaData as Record<string, string | undefined>)["content-type"];
      return { version: stat.etag, size: stat.size, lastModified: stat.lastModified, contentType: contentType || "application/octet-stream" };
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "NotFound" || code === "NoSuchKey") return null;
      throw err;
    }
  }

  async openFile(key: string): Promise<Storage.OpenedFile | null> {
    // One GET, whose own headers describe its body. A metadata read followed by a download could
    // see two different revisions on a bucket without versioning.
    let response;
    try {
      response = await getMinioClient().makeRequestAsync({ method: "GET", bucketName: this.bucket, objectName: key }, "", [200]);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "NotFound" || code === "NoSuchKey") return null;
      throw err;
    }
    const header = (name: string) => {
      const value = response.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    const length = Number(header("content-length"));
    const modified = header("last-modified");
    return {
      body: ${ReadableStream}.toWeb(response) as ReadableStream<Uint8Array>,
      size: Number.isSafeInteger(length) && length >= 0 ? length : null,
      contentType: header("content-type") || "application/octet-stream",
      version: String(header("etag") ?? "").replace(/^"|"$/g, ""),
      lastModified: modified ? new Date(modified) : new Date(),
    };
  }

  /** The bucket is reached only through the panel's server, so there are no direct URLs. */
  async publicUrl(_key: string): Promise<string | null> {
    return null;
  }

  /** The store refuses a stale write itself (If-Match). */
  supportsConditionalReplace(): boolean {
    return true;
  }

  async writeFile(key: string, data: Buffer, options: { contentType?: string; ifVersion: string | null }): Promise<Storage.FileVersion> {
    // putObject() can't send conditional headers, so this is the S3 PutObject request itself:
    // MinIO stores the object only if the path is free (If-None-Match) or still at the version
    // the caller saw (If-Match), atomically.
    const condition = options.ifVersion === null ? { "If-None-Match": "*" } : { "If-Match": \`"\${options.ifVersion}"\` };
    try {
      const response = await getMinioClient().makeRequestAsync(
        {
          method: "PUT",
          bucketName: this.bucket,
          objectName: key,
          headers: {
            "Content-Type": options.contentType ?? "application/octet-stream",
            // MinIO closes the connection after refusing a condition, so don't reuse it.
            Connection: "close",
            ...condition,
          },
        },
        data,
        [200],
      );
      response.resume();
      const etag = String(response.headers.etag ?? "").replace(/^"|"$/g, "");
      return { version: etag, size: data.length, lastModified: new Date() };
    } catch (err) {
      if ((err as { code?: string }).code === "PreconditionFailed") {
        throw new StorageConflictError(await this.statFile(key));
      }
      throw err;
    }
  }

  async listFiles(prefix = ""): Promise<Storage.StorageFileEntry[]> {
    const out: Storage.StorageFileEntry[] = [];
    const stream = getMinioClient().listObjectsV2(this.bucket, prefix, true);
    await new Promise<void>((resolve, reject) => {
      stream.on("data", (obj) => {
        if ("name" in obj && obj.name) {
          out.push({
            key: obj.name,
            size: obj.size,
            lastModified: obj.lastModified,
          });
        }
      });
      stream.on("end", () => resolve());
      stream.on("error", reject);
    });
    return out;
  }
}

export function getMinioStorage(): MinioStorage {
  if (!minioImpl) {
    minioImpl = new MinioStorage(getMinioConfig().bucket);
  }
  return minioImpl;
}

/** Ensure default bucket exists on startup. */
export async function ensureMinioBucketReady(): Promise<void> {
  await getMinioStorage().ensureBucket();
}
`;

export default writeMinioStorage;
