import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../../src/steps/generate-storage";
import { fakeMinio } from "../helpers/fake-minio";
import { TRPCErrorStub, loadGeneratedModule, nextServerStub, trpcRouterStub } from "../helpers/generated-module";

// Regression: a blank folder id became the empty prefix, and deleting a folder by that prefix
// removed every object in the bucket. Drive's delete endpoints (REST and tRPC, the selection
// delete and the folder delete) must refuse blank and root folder requests at the server, and
// delete nothing.

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function bucket() {
  return new Map<string, Buffer>([
    ["top.txt", Buffer.from("x")],
    ["photos/a.jpg", Buffer.from("x")],
    ["photos/.keep", Buffer.alloc(0)],
  ]);
}

function panel(api: "rest" | "trpc") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-root-delete-${api}-`));
  dirs.push(dir);
  generateStorage({ provider: "minio" }, api, dir);
  return dir;
}

const BLANK_FOLDERS = ["", "   ", "/"];

describe.each(BLANK_FOLDERS)("folder id %j", (folderId) => {
  test("the REST selection delete refuses it and keeps every object", async () => {
    const objects = bucket();
    const route = loadGeneratedModule(panel("rest"), "app/api/drive/delete/route.ts", { "next/server": nextServerStub, minio: fakeMinio(objects) });

    const response = await route.POST(new Request("http://panel/api/drive/delete", { method: "POST", body: JSON.stringify({ folders: [folderId], files: [] }) }));

    expect(response.status).toBe(400);
    expect([...objects.keys()].sort()).toEqual(["photos/.keep", "photos/a.jpg", "top.txt"]);
  });

  test("the REST folder delete refuses it and keeps every object", async () => {
    const objects = bucket();
    const route = loadGeneratedModule(panel("rest"), "app/api/drive/folders/route.ts", { "next/server": nextServerStub, minio: fakeMinio(objects) });
    const request = Object.assign(new Request("http://panel/api/drive/folders", { method: "DELETE" }), {
      nextUrl: new URL(`http://panel/api/drive/folders?folderId=${encodeURIComponent(folderId)}`),
    });

    const response = await route.DELETE(request);

    expect(response.status).toBe(400);
    expect(objects.size).toBe(3);
  });

  test("the tRPC procedures refuse it and keep every object", async () => {
    const objects = bucket();
    const { driveRouter } = loadGeneratedModule(panel("trpc"), "server/trpc/routers/drive.ts", {
      "@/server/trpc/init": trpcRouterStub(),
      "@trpc/server": { TRPCError: TRPCErrorStub },
      minio: fakeMinio(objects),
    });

    await expect(driveRouter.deleteSelection.call({ folders: [folderId], files: [] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(driveRouter.deleteFolder.call({ folderId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(objects.size).toBe(3);
  });
});

test("a folder deletion removes only that folder's exact prefix", async () => {
  const objects = bucket();
  objects.set("photos-old/b.jpg", Buffer.from("x"));
  const route = loadGeneratedModule(panel("rest"), "app/api/drive/delete/route.ts", { "next/server": nextServerStub, minio: fakeMinio(objects) });

  const response = await route.POST(new Request("http://panel/api/drive/delete", { method: "POST", body: JSON.stringify({ folders: ["photos"], files: [] }) }));

  expect(response.status).toBe(200);
  expect([...objects.keys()].sort()).toEqual(["photos-old/b.jpg", "top.txt"]);
});
