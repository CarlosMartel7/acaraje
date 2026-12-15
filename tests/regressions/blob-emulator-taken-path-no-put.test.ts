import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../../src/steps/generate-storage";
import { fakeVercelBlob } from "../helpers/fake-vercel-blob";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";

// Regression: an upload to a taken path relied on put(allowOverwrite: false) being refused. The
// local emulator refuses it with "unknown_error", which the SDK retries with backoff for minutes,
// so the upload hung instead of answering with a conflict. A taken path must be detected without
// attempting the write.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-blob-taken-path-"));
generateStorage({ provider: "vercel-blob", access: "private" }, "rest", dir);
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.VERCEL_BLOB_API_URL;
});

test("an upload to a taken path on the emulator is a conflict without a write attempt", async () => {
  process.env.VERCEL_BLOB_API_URL = "http://localhost:3100/api/blob";
  const store = fakeVercelBlob({ enforceIfMatch: false, takenPathError: "unknown" });
  store.seed("docs/report.txt");

  const form = new FormData();
  form.append("file", new File(["second"], "report.txt", { type: "text/plain" }));
  form.append("folderId", "docs/");
  form.append("displayName", "report.txt");
  const response = await loadGeneratedModule(dir, "app/api/drive/upload/route.ts", { "next/server": nextServerStub, "@vercel/blob": store.sdk }).POST(
    new Request("http://panel/api/drive/upload", { method: "POST", body: form }),
  );

  expect(response.status).toBe(409);
  expect(store.calls.filter((c) => c.op === "put")).toEqual([]);
});
