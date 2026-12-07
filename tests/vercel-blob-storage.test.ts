import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../src/steps/generate-storage";
import { ApiLayer } from "../src/shared/api-layer";
import { BlobAccess } from "../src/shared/storage";
import { typeCheckStorage } from "./helpers/type-check";

jest.setTimeout(120000);

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function blobPanel(api: ApiLayer, access: BlobAccess = "private"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-blob-${api}-${access}-`));
  dirs.push(dir);
  generateStorage({ provider: "vercel-blob", access }, api, dir);
  return dir;
}

const read = (dir: string, ...segments: string[]) => fs.readFileSync(path.join(dir, ...segments), "utf-8");

function allFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? allFiles(full) : [full];
  });
}

describe.each(["rest", "trpc"] as ApiLayer[])("Vercel Blob storage (%s)", (api) => {
  const dir = blobPanel(api);

  test("type-checks against the real @vercel/blob SDK", () => {
    expect(typeCheckStorage(dir)).toBe("");
  });

  test("reports vercel-blob and the store's access as the panel's storage info", () => {
    expect(read(dir, "lib", "storage", "info.ts")).toContain('{ driver: "vercel-blob", access: "private" }');
    const source = api === "rest" ? read(dir, "app", "api", "drive", "storage-config", "route.ts") : read(dir, "server", "trpc", "routers", "drive.ts");
    expect(source).toContain("getStorageInfo");
  });

  test("calls the Vercel Blob functions, never another provider's", () => {
    const routes = api === "rest" ? allFiles(path.join(dir, "app", "api", "drive")) : [path.join(dir, "server", "trpc", "routers", "drive.ts")];
    const source = [...routes, ...allFiles(path.join(dir, "lib", "storage"))].map((file) => fs.readFileSync(file, "utf-8")).join("\n");
    expect(source).toContain("getVercelBlobStorage");
    expect(source).toContain("deleteVercelBlobFolderRecursive");
    expect(source).not.toMatch(/Minio|Gcs/);
  });
});

test("the deliberate type error control: a broken generated storage file is reported", () => {
  const dir = blobPanel("rest");
  fs.appendFileSync(path.join(dir, "lib", "storage", "storage.ts"), '\nexport const deliberateMismatch: number = "not a number";\n');
  expect(typeCheckStorage(dir)).toContain("error TS2322");
});

test("a store is private unless public access was chosen", () => {
  expect(read(blobPanel("rest"), "lib", "storage", "config.ts")).toContain('VERCEL_BLOB_ACCESS: Storage.BlobAccess = "private"');
  const publicPanel = blobPanel("rest", "public");
  expect(read(publicPanel, "lib", "storage", "config.ts")).toContain('VERCEL_BLOB_ACCESS: Storage.BlobAccess = "public"');
  expect(read(publicPanel, "lib", "storage", "info.ts")).toContain('{ driver: "vercel-blob", access: "public" }');
});

test("uploads keep the exact object path (no random suffix)", () => {
  const storage = read(blobPanel("rest"), "lib", "storage", "storage.ts");
  expect(storage).toContain("addRandomSuffix: false");
});

test("lib/storage/index.ts aliases the Vercel Blob functions to the generic names", () => {
  const index = read(blobPanel("rest"), "lib", "storage", "index.ts");
  expect(index).toContain("getVercelBlobStorage as getObjectStorage");
  expect(index).toContain("ensureVercelBlobStoreReady as ensureBucketReady");
  expect(index).toContain("listVercelBlobFoldersFlat as listStorageFoldersFlat");
  expect(index).toContain("deleteVercelBlobFolderRecursive as deleteStorageFolderRecursive");
});

test("credentials stay in the server environment: no generated storage file holds or names a token value", () => {
  for (const api of ["rest", "trpc"] as ApiLayer[]) {
    for (const file of allFiles(blobPanel(api))) {
      const content = fs.readFileSync(file, "utf-8");
      expect(content).not.toMatch(/vercel_blob_rw_/);
      expect(content).not.toMatch(/token\s*:/i);
    }
  }
});
