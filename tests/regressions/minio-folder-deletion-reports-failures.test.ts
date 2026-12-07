import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../../src/steps/generate-storage";
import { fakeMinio } from "../helpers/fake-minio";
import { TRPCErrorStub, loadGeneratedModule, nextServerStub, trpcRouterStub } from "../helpers/generated-module";

// Regression (PR #23 audit, finding 3): minio 8's removeObjects() returns per-object failures in its
// result instead of throwing, and the MinIO folder delete ignored that result, so a folder deletion
// that left files behind was reported as a success.

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function panel(api: "rest" | "trpc") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-minio-partial-${api}-`));
  dirs.push(dir);
  generateStorage({ provider: "minio" }, api, dir);
  return dir;
}

// 1200 files: the 1000-object first batch has one failure, and the second batch still runs.
function bucket() {
  const objects = new Map<string, Buffer>();
  for (let i = 0; i < 1200; i++) objects.set(`docs/${String(i).padStart(4, "0")}.txt`, Buffer.from("x"));
  objects.set("keep.txt", Buffer.from("x"));
  return objects;
}
const FAILING = new Set(["docs/0007.txt"]);

test("REST: one failed file in a batch is reported as remaining, and the other batches still run", async () => {
  const objects = bucket();
  const route = loadGeneratedModule(panel("rest"), "app/api/drive/delete/route.ts", { "next/server": nextServerStub, minio: fakeMinio(objects, { failToRemove: FAILING }) });

  const response = await route.POST(new Request("http://panel/api/drive/delete", { method: "POST", body: JSON.stringify({ folders: ["docs/"], files: [] }) }));

  expect(response.status).toBe(500);
  expect(response.body.remaining).toEqual(["docs/0007.txt"]);
  expect([...objects.keys()].sort()).toEqual(["docs/0007.txt", "keep.txt"]);
});

test("tRPC: the folder delete reports the remaining file instead of succeeding", async () => {
  const objects = bucket();
  const router = loadGeneratedModule(panel("trpc"), "server/trpc/routers/drive.ts", {
    "@/server/trpc/init": trpcRouterStub(),
    "@trpc/server": { TRPCError: TRPCErrorStub },
    minio: fakeMinio(objects, { failToRemove: FAILING }),
  }).driveRouter;

  await expect(router.deleteFolder.call({ folderId: "docs/" })).rejects.toThrow(/still in storage \(1 item\(s\)\)/);
  expect([...objects.keys()].sort()).toEqual(["docs/0007.txt", "keep.txt"]);
});

// A result shaped like minio's published type ({ Error: {...} }), and a failure that names no
// object, which leaves its whole batch counted as remaining.
test.each([
  ["the published { Error } shape", (batch: string[]) => batch.filter((k) => k === "docs/0007.txt").map((Key) => ({ Error: { Code: "AccessDenied", Key } })), ["docs/0007.txt"]],
  ["a failure without a key", (batch: string[]) => (batch.includes("docs/0007.txt") ? [{ Code: "InternalError", Message: "We encountered an internal error." }] : []), 1000],
])("REST: %s is reported as remaining", async (_label, failures, expected) => {
  const objects = bucket();
  const { Client } = fakeMinio(objects);
  class FailingClient extends Client {
    async removeObjects(bucketName: string, names: string[]) {
      const result = failures(names);
      const failed = new Set(result.length ? (Array.isArray(expected) ? expected : names) : []);
      await super.removeObjects(bucketName, names.filter((n) => !failed.has(n)));
      return result;
    }
  }
  const route = loadGeneratedModule(panel("rest"), "app/api/drive/delete/route.ts", { "next/server": nextServerStub, minio: { Client: FailingClient } });

  const response = await route.POST(new Request("http://panel/api/drive/delete", { method: "POST", body: JSON.stringify({ folders: ["docs/"], files: [] }) }));

  expect(response.status).toBe(500);
  if (Array.isArray(expected)) expect(response.body.remaining).toEqual(expected);
  else expect(response.body.remaining).toHaveLength(expected);
});
