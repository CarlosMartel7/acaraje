import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../../src/steps/generate-storage";
import { typeCheckStorage } from "../helpers/type-check";

// Regression: lib/storage/contents.ts for Google Cloud Storage read `apiResponse?.prefixes`, but the
// SDK types getFiles()'s raw API response as `{}`, so a GCS panel failed to compile
// ("Property 'prefixes' does not exist on type '{}'").

jest.setTimeout(120000);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-gcs-contents-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a GCS panel's storage code type-checks against @google-cloud/storage", () => {
  generateStorage({ provider: "gcs" }, "rest", dir);
  expect(typeCheckStorage(dir)).toBe("");
});
