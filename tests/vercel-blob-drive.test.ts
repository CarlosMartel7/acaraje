import fs from "fs";
import os from "os";
import path from "path";
import { BlobAccessError, BlobError } from "@vercel/blob";

import { generateStorage } from "../src/steps/generate-storage";
import { fakeVercelBlob } from "./helpers/fake-vercel-blob";
import { TRPCErrorStub, loadGeneratedModule, nextServerStub, trpcRouterStub } from "./helpers/generated-module";

// Drive's browsing and deletion against Vercel Blob, through the generated REST routes and tRPC
// router, with the SDK replaced by an in-memory store (tests/helpers/fake-vercel-blob.ts).

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function panel(api: "rest" | "trpc") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-blob-drive-${api}-`));
  dirs.push(dir);
  generateStorage({ provider: "vercel-blob", access: "private" }, api, dir);
  return dir;
}
const restDir = panel("rest");
const trpcDir = panel("trpc");

function rest(store: ReturnType<typeof fakeVercelBlob>) {
  const stubs = { "next/server": nextServerStub, "@vercel/blob": store.sdk };
  const get = (route: string, query = "") =>
    loadGeneratedModule(restDir, `app/api/drive/${route}/route.ts`, stubs).GET(
      Object.assign(new Request(`http://panel/api/drive/${route}${query}`), { nextUrl: new URL(`http://panel/api/drive/${route}${query}`) }),
    );
  return {
    contents: (prefix: string) => get("contents", `?prefix=${encodeURIComponent(prefix)}`),
    folders: () => get("folders"),
    storageConfig: () => get("storage-config"),
    createFolder: (name: string, parentId?: string) =>
      loadGeneratedModule(restDir, "app/api/drive/folders/route.ts", stubs).POST(
        new Request("http://panel/api/drive/folders", { method: "POST", body: JSON.stringify({ name, parentId }) }),
      ),
    deleteSelection: (body: { folders?: string[]; files?: string[] }) =>
      loadGeneratedModule(restDir, "app/api/drive/delete/route.ts", stubs).POST(
        new Request("http://panel/api/drive/delete", { method: "POST", body: JSON.stringify(body) }),
      ),
  };
}

function trpc(store: ReturnType<typeof fakeVercelBlob>) {
  return loadGeneratedModule(trpcDir, "server/trpc/routers/drive.ts", {
    "@/server/trpc/init": trpcRouterStub(),
    "@trpc/server": { TRPCError: TRPCErrorStub },
    "@vercel/blob": store.sdk,
  }).driveRouter;
}

describe("browsing", () => {
  test("follows the listing across pages, hides .keep markers and keeps empty folders", async () => {
    const store = fakeVercelBlob({ pageSize: 2 });
    store.seed("docs/a.txt", "docs/b.txt", "docs/c.txt", "docs/empty/.keep", "docs/nested/deep/d.txt", "docs/.keep");

    const response = await rest(store).contents("docs");

    expect(response.status).toBe(200);
    expect(response.body.files.map((f: { name: string }) => f.name)).toEqual(["a.txt", "b.txt", "c.txt"]);
    expect(response.body.folders).toEqual([
      { id: "docs/empty/", name: "empty" },
      { id: "docs/nested/", name: "nested" },
    ]);
    expect(store.calls.filter((c) => c.op === "list").length).toBeGreaterThan(1);
  });

  test("the folder tree includes empty folders and every nesting level, across pages", async () => {
    const store = fakeVercelBlob({ pageSize: 2 });
    store.seed("a/.keep", "a/b/c/file.txt", "z.txt");

    const response = await rest(store).folders();

    expect(response.body.folders.map((f: { id: string }) => f.id).sort()).toEqual(["a/", "a/b/", "a/b/c/"]);
  });

  test("an empty folder is created as a hidden .keep marker", async () => {
    const store = fakeVercelBlob();

    const response = await rest(store).createFolder("reports", "docs/");

    expect(response.body).toMatchObject({ id: "docs/reports/", name: "reports" });
    expect([...store.objects.keys()]).toEqual(["docs/reports/.keep"]);
  });

  test("storage-config reports the provider and the store's access", async () => {
    expect((await rest(fakeVercelBlob()).storageConfig()).body).toEqual({ driver: "vercel-blob", access: "private" });
    expect(await trpc(fakeVercelBlob()).storageConfig.call()).toEqual({ driver: "vercel-blob", access: "private" });
  });
});

describe("deletion", () => {
  test("deletes a folder's exact prefix with every nested file and marker, and nothing else", async () => {
    const store = fakeVercelBlob({ pageSize: 2 });
    store.seed("photos/.keep", "photos/a.jpg", "photos/2024/b.jpg", "photos/2024/.keep", "photos-old/c.jpg", "top.txt");

    const response = await rest(store).deleteSelection({ folders: ["photos"] });

    expect(response.status).toBe(200);
    expect([...store.objects.keys()].sort()).toEqual(["photos-old/c.jpg", "top.txt"]);
  });

  test.each([[""], ["  "], ["/"], ["//"]])("refuses the root folder %j in REST and tRPC, deleting nothing", async (folderId) => {
    const store = fakeVercelBlob();
    store.seed("a.txt", "docs/b.txt");

    expect((await rest(store).deleteSelection({ folders: [folderId], files: ["a.txt"] })).status).toBe(400);
    await expect(trpc(store).deleteSelection.call({ folders: [folderId], files: [] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(trpc(store).deleteFolder.call({ folderId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(store.objects.size).toBe(2);
    expect(store.calls.filter((c) => c.op === "del")).toEqual([]);
  });

  test("a partial failure reports what remains, and the files that could be deleted are gone", async () => {
    const store = fakeVercelBlob();
    const big = Array.from({ length: 1500 }, (_, i) => `bulk/${String(i).padStart(4, "0")}.txt`);
    store.seed(...big, "keep.txt");
    let dels = 0;
    store.fail((op) => (op === "del" && ++dels === 2 ? new BlobError("Vercel Blob: Unknown error") : null));

    const response = await rest(store).deleteSelection({ folders: ["bulk/"] });

    expect(response.status).toBe(500);
    expect(response.body.error).toMatch(/Some files could not be deleted and are still in storage \(500 item\(s\)\)/);
    expect(response.body.remaining).toHaveLength(500);
    expect(store.objects.size).toBe(501);
  });

  test("files are attempted even when one of them fails, and the failure is reported as partial", async () => {
    const store = fakeVercelBlob();
    store.seed("a.txt", "b.txt");
    store.fail((op, arg) => (op === "del" && JSON.stringify(arg).includes("a.txt") ? new BlobError("Vercel Blob: Unknown error") : null));

    await expect(trpc(store).deleteSelection.call({ files: ["a.txt", "b.txt"], folders: [] })).rejects.toThrow(/still in storage \(1 item\(s\)\)/);
    expect([...store.objects.keys()]).toEqual(["a.txt"]);
  });
});

describe("store failures", () => {
  const unreachable = Object.assign(new TypeError("fetch failed"), {});

  test("an unreachable store is reported as such (503), naming the emulator command", async () => {
    const store = fakeVercelBlob();
    store.fail(() => unreachable);

    const response = await rest(store).contents("");

    expect(response.status).toBe(503);
    expect(response.body.error).toMatch(/Can't reach the Vercel Blob store/);
    expect(response.body.error).toContain("docker compose up -d vercel-blob");
  });

  test("missing credentials say which variable to set", async () => {
    const store = fakeVercelBlob();
    store.fail(() => new BlobError("Vercel Blob: No blob credentials found. Pass a `token` option, set `BLOB_READ_WRITE_TOKEN`..."));

    const response = await rest(store).folders();

    expect(response.status).toBe(503);
    expect(response.body.error).toBe("Vercel Blob isn't configured: set BLOB_READ_WRITE_TOKEN in the server environment and restart the panel.");
  });

  test("rejected credentials are reported through tRPC with their own message", async () => {
    const store = fakeVercelBlob();
    store.fail(() => new BlobAccessError());

    await expect(trpc(store).contents.call({ prefix: "" })).rejects.toThrow(/rejected the panel's credentials/);
  });

  test("a folder deletion against an unreachable store is a store error, not a partial one", async () => {
    const store = fakeVercelBlob();
    store.seed("docs/a.txt");
    store.fail((op) => (op === "del" ? unreachable : null));

    const response = await rest(store).deleteSelection({ folders: ["docs"] });

    expect(response.status).toBe(503);
    expect(response.body.remaining).toBeUndefined();
  });
});
