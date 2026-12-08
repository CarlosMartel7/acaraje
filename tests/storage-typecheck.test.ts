import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../src/steps/generate-storage";
import { ApiLayer } from "../src/shared/api-layer";
import { StorageSettings } from "../src/shared/storage";
import { typeCheckStorage } from "./helpers/type-check";

// Every provider's storage code (lib/storage, the drive routes or router) compiles against its real
// SDK, in both API layers.
jest.setTimeout(120000);

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

const SETTINGS: StorageSettings[] = [
  { provider: "minio" },
  { provider: "gcs" },
  { provider: "vercel-blob", access: "private" },
  { provider: "vercel-blob", access: "public" },
];

describe.each(SETTINGS.flatMap((settings) => (["rest", "trpc"] as ApiLayer[]).map((api) => [settings, api] as const)))(
  "%j + %s",
  (settings, api) => {
    test("type-checks against the provider's SDK", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-storage-tsc-${settings.provider}-${api}-`));
      dirs.push(dir);
      generateStorage(settings, api, dir);
      expect(typeCheckStorage(dir)).toBe("");
    });
  },
);
