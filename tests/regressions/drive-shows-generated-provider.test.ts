import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../../src/steps/generate-components";
import { generateStorage } from "../../src/steps/generate-storage";

// Regression: Drive's storage card always said "MinIO". Its provider was hardcoded in the page
// (useState<Drive.DriveType>("minio")) and Drive.DriveType only knew "minio", so a panel generated
// for Google Cloud Storage labelled its storage MinIO. The card must show the provider the panel
// was generated for, which /api/drive/storage-config reports.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-drive-provider-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

generateComponents("Acaraje", "rest", dir);
generateStorage({ provider: "gcs" }, "rest", dir);

const read = (...segments: string[]) => fs.readFileSync(path.join(dir, ...segments), "utf-8");

test("the Drive page takes the provider from the storage config, not a hardcoded MinIO", () => {
  const page = read("components", "routes", "drive", "index.tsx");
  expect(page).not.toContain('"minio"');
  expect(page).toContain("useStorageConfig");
  expect(page).toContain("value={storageInfo?.driver}");
});

test("the storage card has a label for every provider", () => {
  const card = read("components", "routes", "drive", "select-drive.tsx");
  expect(card).toContain('gcs: "Google Cloud Storage"');
  expect(card).toContain('"vercel-blob": "Vercel Blob"');
});

test("the GCS panel's storage config reports gcs", () => {
  expect(read("lib", "storage", "info.ts")).toContain('driver: "gcs"');
  expect(read("app", "api", "drive", "storage-config", "route.ts")).toContain("getStorageInfo");
});
