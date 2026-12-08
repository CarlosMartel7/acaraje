import path from "path";
import { Readable } from "stream";

// The installed SDK's own DeleteResult parser. Its package exports don't expose it, so it is loaded
// by path.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { removeObjectsParser } = require(path.join(path.dirname(require.resolve("minio")), "internal", "xml-parser.js")) as {
  removeObjectsParser(xml: string): unknown[];
};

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
    // Per-object failures come back the way minio 8 builds them: from the S3 DeleteResult
    // response, through the SDK's own parser (whose output differs from its published type).
    async removeObjects(_bucket: string, names: string[]) {
      const errors = names
        .filter((name) => options.failToRemove?.has(name))
        .map((name) => `<Error><Code>AccessDenied</Code><Message>Access Denied.</Message><Key>${name}</Key></Error>`);
      for (const name of names) if (!options.failToRemove?.has(name)) objects.delete(name);
      return removeObjectsParser(`<?xml version="1.0" encoding="UTF-8"?><DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${errors.join("")}</DeleteResult>`);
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
