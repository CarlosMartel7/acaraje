import { Readable } from "stream";

/**
 * An in-memory stand-in for the "minio" package's Client, covering the calls the generated MinIO
 * storage code makes. Every instance shares `objects`, so a test can seed and inspect the bucket.
 */
export function fakeMinio(objects: Map<string, Buffer>) {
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
    async removeObjects(_bucket: string, names: string[]) {
      for (const name of names) objects.delete(name);
    }
    async removeObject(_bucket: string, name: string) {
      objects.delete(name);
    }
    async putObject(_bucket: string, name: string, data: Buffer) {
      objects.set(name, Buffer.from(data));
    }
  }
  return { Client };
}
