import { Readable } from "stream";

/**
 * An in-memory stand-in for the "minio" package's Client, covering the calls the generated MinIO
 * storage code makes. Every instance shares `objects`, so a test can seed and inspect the bucket.
 */
export function fakeMinio(
  objects: Map<string, Buffer>,
  options: { failToRemove?: Set<string>; afterStat?: (name: string) => void } = {},
) {
  class Client {
    async bucketExists() {
      return true;
    }
    async makeBucket() {}
    listObjectsV2(_bucket: string, prefix: string, recursive: boolean) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      const entries: { name?: string; prefix?: string; size?: number; lastModified?: Date }[] = [];
      const folders = new Set<string>();
      for (const key of keys) {
        const rest = key.slice(prefix.length);
        if (!recursive && rest.includes("/")) {
          const folder = prefix + rest.slice(0, rest.indexOf("/") + 1);
          if (!folders.has(folder)) entries.push({ prefix: folder });
          folders.add(folder);
        } else {
          entries.push({ name: key, size: objects.get(key)!.length, lastModified: new Date(0) });
        }
      }
      return Readable.from(entries);
    }
    // Like minio 8: per-object failures come back in the result instead of being thrown.
    async removeObjects(_bucket: string, names: string[]) {
      const results: { Error?: { Code: string; Message: string; Key: string } }[] = [];
      for (const name of names) {
        if (options.failToRemove?.has(name)) {
          results.push({ Error: { Code: "AccessDenied", Message: "Access Denied.", Key: name } });
        } else {
          objects.delete(name);
        }
      }
      return results;
    }
    async removeObject(_bucket: string, name: string) {
      objects.delete(name);
    }
    // afterStat lets a test replace the object between a metadata read and the download.
    async statObject(_bucket: string, name: string) {
      const data = objects.get(name);
      if (!data) throw Object.assign(new Error("Not Found"), { code: "NotFound" });
      const stat = { size: data.length, etag: `etag-${data.length}`, lastModified: new Date(0), metaData: { "content-type": "text/plain" }, versionId: null };
      options.afterStat?.(name);
      return stat;
    }
    async getObject(_bucket: string, name: string) {
      const data = objects.get(name);
      if (!data) throw Object.assign(new Error("Not Found"), { code: "NoSuchKey" });
      return Readable.from([data]);
    }
    // A raw S3 request, as makeRequestAsync sends it: GET answers with the object and its headers.
    async makeRequestAsync(opts: { method: string; objectName: string }) {
      const data = objects.get(opts.objectName);
      if (opts.method !== "GET") throw new Error(`fakeMinio: unsupported ${opts.method}`);
      if (!data) throw Object.assign(new Error("Not Found"), { code: "NoSuchKey" });
      return Object.assign(Readable.from([data]), {
        statusCode: 200,
        headers: { "content-length": String(data.length), "content-type": "text/plain", etag: `"etag-${data.length}"`, "last-modified": new Date(0).toUTCString() },
      });
    }
    async putObject(_bucket: string, name: string, data: Buffer) {
      objects.set(name, Buffer.from(data));
    }
  }
  return { Client };
}
