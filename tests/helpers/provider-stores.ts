import { Readable } from "stream";

import { fakeVercelBlob } from "./fake-vercel-blob";

export type ProviderName = "minio" | "gcs" | "vercel-blob";

type StoredObject = { body: Buffer; contentType: string; generation: number; updated: Date };

/**
 * One in-memory bucket served through each provider SDK's own call shapes (the "minio" Client,
 * "@google-cloud/storage" Storage, "@vercel/blob"), so the generated lib/storage code of every
 * provider runs unchanged against it. Covers metadata reads, downloads, plain and conditional
 * writes and single deletions: what record saves, file delivery, uploads and presets use. `down`
 * makes every SDK call fail as an unreachable store would.
 */
export interface ProviderStore {
  /** Module stubs for loadGeneratedModule. */
  stubs: Record<string, unknown>;
  seed(key: string, body: string, contentType: string): void;
  keys(): string[];
  body(key: string): string | undefined;
  setDown(down: boolean): void;
}

export function providerStore(provider: ProviderName): ProviderStore {
  if (provider === "vercel-blob") return blobStore();
  const objects = new Map<string, StoredObject>();
  const state = { down: false, generation: 0 };
  const reachable = () => {
    if (state.down) throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:443"), { code: "ECONNREFUSED" });
  };
  const write = (key: string, body: Buffer, contentType: string) => {
    const object = { body: Buffer.from(body), contentType, generation: ++state.generation, updated: new Date(state.generation * 1000) };
    objects.set(key, object);
    return object;
  };
  const common = {
    seed: (key: string, body: string, contentType: string) => void write(key, Buffer.from(body), contentType),
    keys: () => [...objects.keys()].sort(),
    body: (key: string) => objects.get(key)?.body.toString(),
    setDown: (down: boolean) => {
      state.down = down;
    },
  };
  return { ...common, stubs: provider === "minio" ? { minio: minioSdk(objects, reachable, write) } : { "@google-cloud/storage": gcsSdk(objects, reachable, write) } };
}

function minioSdk(objects: Map<string, StoredObject>, reachable: () => void, write: (key: string, body: Buffer, type: string) => StoredObject) {
  const notFound = () => Object.assign(new Error("Not Found"), { code: "NotFound" });
  class Client {
    async bucketExists() {
      reachable();
      return true;
    }
    async makeBucket() {}
    async putObject(_bucket: string, name: string, data: Buffer, _size?: number, meta: Record<string, string> = {}) {
      reachable();
      write(name, Buffer.from(data), meta["Content-Type"] ?? "application/octet-stream");
      return { etag: `g${objects.get(name)!.generation}` };
    }
    async removeObject(_bucket: string, name: string) {
      reachable();
      objects.delete(name);
    }
    listObjectsV2(_bucket: string, prefix = "", recursive = true) {
      reachable();
      const entries: Array<{ name?: string; prefix?: string; size?: number; lastModified?: Date }> = [];
      const folders = new Set<string>();
      for (const [name, object] of objects) {
        if (!name.startsWith(prefix)) continue;
        const remainder = name.slice(prefix.length);
        const slash = remainder.indexOf("/");
        if (!recursive && slash >= 0) folders.add(prefix + remainder.slice(0, slash + 1));
        else entries.push({ name, size: object.body.length, lastModified: object.updated });
      }
      entries.push(...[...folders].map((folder) => ({ prefix: folder })));
      return Readable.from(entries);
    }
    async statObject(_bucket: string, name: string) {
      reachable();
      const object = objects.get(name);
      if (!object) throw notFound();
      return { size: object.body.length, etag: `g${object.generation}`, lastModified: object.updated, metaData: { "content-type": object.contentType }, versionId: null };
    }
    async makeRequestAsync(opts: { method: string; objectName: string; headers?: Record<string, string> }, data?: Buffer | string) {
      reachable();
      const current = objects.get(opts.objectName);
      if (opts.method === "GET") {
        if (!current) throw Object.assign(new Error("Not Found"), { code: "NoSuchKey" });
        return Object.assign(Readable.from([current.body]), {
          statusCode: 200,
          headers: { "content-length": String(current.body.length), "content-type": current.contentType, etag: `"g${current.generation}"`, "last-modified": current.updated.toUTCString() },
        });
      }
      if (opts.method === "PUT") {
        const headers = opts.headers ?? {};
        const refused = headers["If-None-Match"] === "*" ? current !== undefined : headers["If-Match"] !== undefined && headers["If-Match"] !== `"g${current?.generation}"`;
        if (refused) throw Object.assign(new Error("At least one of the pre-conditions you specified did not hold"), { code: "PreconditionFailed" });
        const stored = write(opts.objectName, Buffer.from(data ?? ""), headers["Content-Type"] ?? "application/octet-stream");
        return Object.assign(Readable.from([]), { statusCode: 200, headers: { etag: `"g${stored.generation}"` } });
      }
      throw new Error(`minio stand-in: unsupported ${opts.method}`);
    }
  }
  return { Client };
}

function gcsSdk(objects: Map<string, StoredObject>, reachable: () => void, write: (key: string, body: Buffer, type: string) => StoredObject) {
  const notFound = () => Object.assign(new Error("No such object"), { code: 404 });
  const file = (key: string) => {
    const handle = {
      metadata: {} as { generation?: number; updated?: string },
      async getMetadata() {
        reachable();
        const object = objects.get(key);
        if (!object) throw notFound();
        return [{ generation: object.generation, size: String(object.body.length), updated: object.updated.toISOString(), contentType: object.contentType }];
      },
      async delete() {
        reachable();
        if (!objects.delete(key)) throw notFound();
      },
      createReadStream() {
        const object = objects.get(key);
        if (!object) throw notFound();
        return Readable.from([object.body]);
      },
      async save(data: Buffer, options: { contentType?: string; preconditionOpts?: { ifGenerationMatch?: number | string } }) {
        reachable();
        const expected = Number(options.preconditionOpts?.ifGenerationMatch ?? -1);
        const current = objects.get(key)?.generation ?? 0;
        if (expected !== -1 && expected !== current) throw Object.assign(new Error("Precondition Failed"), { code: 412 });
        const stored = write(key, data, options.contentType ?? "application/octet-stream");
        handle.metadata = { generation: stored.generation, updated: stored.updated.toISOString() };
      },
    };
    return handle;
  };
  class Storage {
    bucket() {
      return {
        file,
        async getFiles(options: { prefix?: string; delimiter?: string } = {}) {
          reachable();
          const prefix = options.prefix ?? "";
          const names: string[] = [];
          const prefixes = new Set<string>();
          for (const name of objects.keys()) {
            if (!name.startsWith(prefix)) continue;
            const remainder = name.slice(prefix.length);
            const slash = options.delimiter ? remainder.indexOf(options.delimiter) : -1;
            if (slash >= 0) prefixes.add(prefix + remainder.slice(0, slash + 1));
            else names.push(name);
          }
          const files = names.map((name) => ({ name, metadata: { size: objects.get(name)!.body.length, updated: objects.get(name)!.updated.toISOString() } }));
          return [files, undefined, { prefixes: [...prefixes] }];
        },
      };
    }
  }
  return { Storage };
}

function blobStore(): ProviderStore {
  const store = fakeVercelBlob();
  let uploadedAt = 0;
  return {
    stubs: { "@vercel/blob": store.sdk },
    seed: (key, body, contentType) => {
      uploadedAt += 1;
      store.objects.set(key, { body: Buffer.from(body), contentType, etag: `"seed${uploadedAt}"`, uploadedAt: new Date(uploadedAt * 1000) });
    },
    keys: () => [...store.objects.keys()].sort(),
    body: (key) => store.objects.get(key)?.body.toString(),
    setDown: (down) => store.fail(down ? () => Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }) : null),
  };
}
