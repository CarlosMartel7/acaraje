import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../src/steps/generate-storage";
import { writeLog } from "./logger";

function libPath(outDir: string, file: string) {
  return path.join(outDir, "lib", "storage", file);
}

function drivePath(outDir: string, route: string) {
  return path.join(outDir, "app", "api", "drive", route, "route.ts");
}

const LIB_FILES = ["index.ts", "paths.ts", "errors.ts", "info.ts", "delete.ts", "upload.ts", "config.ts", "storage.ts", "contents.ts", "folders.ts"];
const DRIVE_ROUTES = ["contents", "delete", "folders", "storage-config", "upload"];

function generateAndRead(storage: "minio" | "gcs") {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-generate-storage-${storage}-`));
  generateStorage({ provider: storage }, "rest", outDir);

  const lib = Object.fromEntries(
    LIB_FILES.map((file) => [file, fs.readFileSync(libPath(outDir, file), "utf-8")]),
  ) as Record<string, string>;

  const api = Object.fromEntries(
    DRIVE_ROUTES.map((route) => [route, fs.readFileSync(drivePath(outDir, route), "utf-8")]),
  ) as Record<string, string>;

  return { outDir, lib, api };
}

const minio = generateAndRead("minio");
const gcs = generateAndRead("gcs");

writeLog("generate-storage", { minio, gcs }, { minio: minio.outDir, gcs: gcs.outDir });

afterAll(() => {
  fs.rmSync(minio.outDir, { recursive: true, force: true });
  fs.rmSync(gcs.outDir, { recursive: true, force: true });
});

test("writes every lib/storage and app/api/drive file for both drivers", () => {
  for (const { outDir } of [minio, gcs]) {
    for (const file of LIB_FILES) {
      expect(fs.existsSync(libPath(outDir, file))).toBe(true);
    }
    for (const route of DRIVE_ROUTES) {
      expect(fs.existsSync(drivePath(outDir, route))).toBe(true);
    }
  }
});

test("lib/storage/index.ts aliases the driver-specific functions to the generic names", () => {
  expect(minio.lib["index.ts"]).toContain("getMinioStorage as getObjectStorage");
  expect(minio.lib["index.ts"]).toContain("deleteMinioFolderRecursive as deleteStorageFolderRecursive");
  expect(minio.lib["index.ts"]).toContain("listMinioFoldersFlat as listStorageFoldersFlat");

  expect(gcs.lib["index.ts"]).toContain("getGcsStorage as getObjectStorage");
  expect(gcs.lib["index.ts"]).toContain("deleteGcsFolderRecursive as deleteStorageFolderRecursive");
  expect(gcs.lib["index.ts"]).toContain("listGcsFoldersFlat as listStorageFoldersFlat");
});

test("deletions go through lib/storage/delete.ts, which calls the driver-explicit functions", () => {
  for (const { api } of [minio, gcs]) {
    expect(api.delete).toContain("deleteStorageSelection");
    expect(api.folders).toContain("deleteStorageSelection");
  }
  expect(minio.lib["delete.ts"]).toContain("getMinioStorage");
  expect(minio.lib["delete.ts"]).toContain("deleteMinioFolderRecursive");
  expect(gcs.lib["delete.ts"]).toContain("getGcsStorage");
  expect(gcs.lib["delete.ts"]).toContain("deleteGcsFolderRecursive");
});

test("api/drive routes call the driver-explicit functions directly, never the generic alias", () => {

  for (const api of [minio.api, gcs.api]) {
    for (const route of DRIVE_ROUTES) {
      expect(api[route]).not.toContain("getObjectStorage");
      expect(api[route]).not.toContain("deleteStorageFolderRecursive");
      expect(api[route]).not.toContain("listStorageFoldersFlat");
      expect(api[route]).not.toContain("createStorageFolder");
    }
  }
});

test("folders route uses the driver-specific list/create folder functions", () => {
  expect(minio.api.folders).toContain("listMinioFoldersFlat");
  expect(minio.api.folders).toContain("createMinioFolder");

  expect(gcs.api.folders).toContain("listGcsFoldersFlat");
  expect(gcs.api.folders).toContain("createGcsFolder");
});

test("uploads go through lib/storage/upload.ts, which calls the driver-specific storage getter", () => {
  expect(minio.api.upload).toContain("uploadDriveFile");
  expect(minio.lib["upload.ts"]).toContain("getMinioStorage()");
  expect(gcs.lib["upload.ts"]).toContain("getGcsStorage()");
});

test("lib/storage/info.ts bakes in the literal driver name, and storage-config serves it", () => {
  expect(minio.lib["info.ts"]).toContain('{ driver: "minio", access: "private" }');
  expect(gcs.lib["info.ts"]).toContain('{ driver: "gcs", access: "private" }');
  expect(minio.api["storage-config"]).toContain("getStorageInfo");
});

test("contents route is storage-agnostic and identical across drivers", () => {
  expect(minio.api.contents).toContain("listFolderContents");
  expect(minio.api.contents).not.toMatch(/Minio|Gcs/);
  expect(minio.api.contents).toBe(gcs.api.contents);
});

test("each generated file imports next/server at most once (fragments were merged, not concatenated)", () => {
  for (const api of [minio.api, gcs.api]) {
    for (const content of Object.values(api)) {
      const matches = content.match(/from "next\/server"/g) ?? [];
      expect(matches.length).toBeLessThanOrEqual(1);
    }
  }
});

test("never leaks an unresolved ts-poet import placeholder into the output", () => {
  for (const { lib, api } of [minio, gcs]) {
    for (const content of [...Object.values(lib), ...Object.values(api)]) {
      expect(content).not.toContain("[object Object]");
    }
  }
});

test("dprint successfully formats every generated file (double-quoted imports, not the raw single-quoted fallback)", () => {
  for (const { lib, api } of [minio, gcs]) {
    for (const content of [...Object.values(lib), ...Object.values(api)]) {
      expect(content).not.toMatch(/from '/);
    }
  }
});

test("is idempotent — running twice doesn't throw and produces the same output", () => {
  const before = minio.api.delete;
  expect(() => generateStorage({ provider: "minio" }, "rest", minio.outDir)).not.toThrow();
  const after = fs.readFileSync(drivePath(minio.outDir, "delete"), "utf-8");
  expect(after).toBe(before);
});
