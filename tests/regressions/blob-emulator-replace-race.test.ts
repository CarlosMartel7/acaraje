import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../../src/steps/generate-storage";
import { fakeVercelBlob } from "../helpers/fake-vercel-blob";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";

// Regression (PR #23 audit, finding 2): on a store that ignores ifMatch, such as the local Vercel
// Blob emulator (reached through VERCEL_BLOB_API_URL), the adapter checked the version and then
// wrote unconditionally, so a write landing in between was overwritten by a "reviewed" replace.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-blob-replace-race-"));
generateStorage({ provider: "vercel-blob", access: "private" }, "rest", dir);
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.VERCEL_BLOB_API_URL;
});

test("a write between the version check and the replace is never overwritten on the emulator", async () => {
  process.env.VERCEL_BLOB_API_URL = "http://localhost:3100/api/blob";
  const store = fakeVercelBlob({ enforceIfMatch: false });
  store.seed("docs/report.txt");
  const reviewed = store.objects.get("docs/report.txt")!.etag;
  store.before("put", () => store.overwrite("docs/report.txt", "written in between"));

  const form = new FormData();
  form.append("file", new File(["replacement"], "report.txt", { type: "text/plain" }));
  form.append("folderId", "docs/");
  form.append("displayName", "report.txt");
  form.append("replaceVersion", reviewed);
  const response = await loadGeneratedModule(dir, "app/api/drive/upload/route.ts", { "next/server": nextServerStub, "@vercel/blob": store.sdk }).POST(
    new Request("http://panel/api/drive/upload", { method: "POST", body: form }),
  );

  // Whatever is stored now (the reviewed file, or the write that landed in between) survives.
  expect(response.status).toBe(409);
  expect(store.objects.get("docs/report.txt")?.body.toString()).not.toBe("replacement");
});
