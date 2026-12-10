import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../../src/steps/generate-storage";
import { fakeMinio } from "../helpers/fake-minio";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";

// Regression (PR #23 audit, finding 4): the MinIO adapter read a file's metadata and then opened
// it in a second request. On a bucket without versioning nothing tied the two together, so a
// replacement in between gave a body with another file's Content-Length.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-minio-download-"));
generateStorage({ provider: "minio" }, "rest", dir);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a file replaced during a download is served with headers that describe the bytes sent", async () => {
  const objects = new Map([["docs/a.txt", Buffer.from("old")]]);
  const minio = fakeMinio(objects, { afterStat: (name) => objects.set(name, Buffer.from("new body")) });
  const url = new URL("http://panel/api/drive/file?key=docs%2Fa.txt");
  const route = loadGeneratedModule(dir, "app/api/drive/file/route.ts", {
    "next/server": nextServerStub,
    minio,
    "@/lib/auth": { requireAuthResponse: async () => ({ session: {} }) },
  });

  const response: Response = await route.GET(Object.assign(new Request(url), { nextUrl: url }));
  const body = Buffer.from(await response.arrayBuffer());

  expect(response.status).toBe(200);
  expect(response.headers.get("content-length")).toBe(String(body.length));
});
