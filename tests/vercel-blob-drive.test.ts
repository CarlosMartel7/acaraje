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
    const info = { driver: "vercel-blob", access: "private", uploadLimitBytes: 4 * 1024 * 1024, replaceSupported: true };
    expect((await rest(fakeVercelBlob()).storageConfig()).body).toEqual(info);
    expect(await trpc(fakeVercelBlob()).storageConfig.call()).toEqual(info);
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

describe("uploads", () => {
  const upload = (store: ReturnType<typeof fakeVercelBlob>, fields: { name: string; body?: string; folderId?: string; replaceVersion?: string }) => {
    const form = new FormData();
    form.append("file", new File([fields.body ?? "new content"], fields.name, { type: "text/plain" }));
    form.append("folderId", fields.folderId ?? "docs/");
    form.append("displayName", fields.name);
    if (fields.replaceVersion) form.append("replaceVersion", fields.replaceVersion);
    return form;
  };
  const restUpload = (store: ReturnType<typeof fakeVercelBlob>, form: FormData) =>
    loadGeneratedModule(restDir, "app/api/drive/upload/route.ts", { "next/server": nextServerStub, "@vercel/blob": store.sdk }).POST(
      new Request("http://panel/api/drive/upload", { method: "POST", body: form }),
    );

  afterEach(() => {
    delete process.env.ACARAJE_UPLOAD_MAX_BYTES;
  });

  test("stores a new file at its exact path, without a random suffix", async () => {
    const store = fakeVercelBlob();

    const response = await restUpload(store, upload(store, { name: "report.txt" }));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: "uploaded", file: { id: "docs/report.txt", name: "report.txt" } });
    expect(store.objects.get("docs/report.txt")?.body.toString()).toBe("new content");
  });

  test("a taken path is a 409 conflict describing the existing file, which stays untouched", async () => {
    const store = fakeVercelBlob();
    store.seed("docs/report.txt");
    const before = store.objects.get("docs/report.txt")!;

    const response = await restUpload(store, upload(store, { name: "report.txt" }));

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      status: "conflict",
      error: 'A file named "report.txt" already exists in this folder.',
      conflict: { key: "docs/report.txt", name: "report.txt", version: before.etag, size: before.body.length },
    });
    expect(store.objects.get("docs/report.txt")).toBe(before);
  });

  test("replacing the reviewed version overwrites the file in place", async () => {
    const store = fakeVercelBlob();
    store.seed("docs/report.txt");
    const reviewed = store.objects.get("docs/report.txt")!.etag;

    const result = await trpc(store).upload.call(upload(store, { name: "report.txt", replaceVersion: reviewed }));

    expect(result).toMatchObject({ status: "uploaded", file: { id: "docs/report.txt" } });
    expect(store.objects.get("docs/report.txt")?.body.toString()).toBe("new content");
  });

  test("a file changed after review is not replaced; the new version comes back to review", async () => {
    const store = fakeVercelBlob();
    store.seed("docs/report.txt");
    const reviewed = store.objects.get("docs/report.txt")!.etag;
    store.overwrite("docs/report.txt", "someone else's edit");
    const changed = store.objects.get("docs/report.txt")!.etag;

    const response = await restUpload(store, upload(store, { name: "report.txt", replaceVersion: reviewed }));

    expect(response.status).toBe(409);
    expect(response.body.error).toBe('"report.txt" changed after you reviewed it. Review the current file before replacing it.');
    expect(response.body.conflict.version).toBe(changed);
    expect(store.objects.get("docs/report.txt")?.body.toString()).toBe("someone else's edit");
  });

  test("the emulator, which ignores ifMatch, refuses every replace and reports it can't replace", async () => {
    process.env.VERCEL_BLOB_API_URL = "http://localhost:3100/api/blob";
    try {
      const store = fakeVercelBlob({ enforceIfMatch: false });
      store.seed("docs/report.txt");
      const reviewed = store.objects.get("docs/report.txt")!.etag;

      const response = await restUpload(store, upload(store, { name: "report.txt", replaceVersion: reviewed }));
      await expect(trpc(store).upload.call(upload(store, { name: "report.txt", replaceVersion: reviewed }))).rejects.toMatchObject({ code: "CONFLICT" });

      expect(response.status).toBe(409);
      expect(response.body.error).toMatch(/can't replace a file safely: rename the upload/);
      expect(store.objects.get("docs/report.txt")?.body.toString()).toBe("docs/report.txt");
      expect(store.calls.filter((c) => c.op === "put")).toEqual([]);
      expect((await trpc(store).storageConfig.call()).replaceSupported).toBe(false);
      // A new file still can't overwrite a taken path there.
      expect((await restUpload(store, upload(store, { name: "report.txt" }))).status).toBe(409);
      expect(store.objects.get("docs/report.txt")?.body.toString()).toBe("docs/report.txt");
    } finally {
      delete process.env.VERCEL_BLOB_API_URL;
    }
  });

  test("a change between the check and the write is refused by the store's own condition", async () => {
    const store = fakeVercelBlob();
    store.seed("docs/report.txt");
    const reviewed = store.objects.get("docs/report.txt")!.etag;
    store.before("put", () => store.overwrite("docs/report.txt", "raced"));

    const result = await trpc(store).upload.call(upload(store, { name: "report.txt", replaceVersion: reviewed }));

    expect(result).toMatchObject({ status: "conflict" });
    expect(store.objects.get("docs/report.txt")?.body.toString()).toBe("raced");
  });

  test("a new file that appears between the check and the write isn't overwritten", async () => {
    const store = fakeVercelBlob();
    store.before("put", () => store.overwrite("docs/report.txt", "arrived first"));

    const response = await restUpload(store, upload(store, { name: "report.txt" }));

    expect(response.status).toBe(409);
    expect(store.objects.get("docs/report.txt")?.body.toString()).toBe("arrived first");
  });

  test("replacing a file that was deleted after review stores the upload at the free path", async () => {
    const store = fakeVercelBlob();
    store.seed("docs/report.txt");
    const reviewed = store.objects.get("docs/report.txt")!.etag;
    store.objects.delete("docs/report.txt");

    const response = await restUpload(store, upload(store, { name: "report.txt", replaceVersion: reviewed }));

    expect(response.status).toBe(200);
    expect(store.objects.get("docs/report.txt")?.body.toString()).toBe("new content");
  });

  test("a file over the 4 MiB default limit is refused with 413 before anything is stored", async () => {
    const store = fakeVercelBlob();

    const response = await restUpload(store, upload(store, { name: "big.bin", body: "x".repeat(4 * 1024 * 1024 + 1) }));

    expect(response.status).toBe(413);
    expect(response.body.error).toBe('"big.bin" is 4 MB, more than the 4 MB upload limit. Upload a smaller file, or raise ACARAJE_UPLOAD_MAX_BYTES if the panel\'s server accepts larger requests.');
    expect(store.calls).toEqual([]);
  });

  test("ACARAJE_UPLOAD_MAX_BYTES sets the limit, in tRPC too, and storage-config reports it", async () => {
    process.env.ACARAJE_UPLOAD_MAX_BYTES = "10";
    const store = fakeVercelBlob();

    await expect(trpc(store).upload.call(upload(store, { name: "a.txt", body: "eleven char" }))).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    expect((await trpc(store).storageConfig.call()).uploadLimitBytes).toBe(10);
    expect(await trpc(store).upload.call(upload(store, { name: "a.txt", body: "ten chars!" }))).toMatchObject({ status: "uploaded" });
  });

  test("an invalid ACARAJE_UPLOAD_MAX_BYTES is refused with an error naming it", async () => {
    process.env.ACARAJE_UPLOAD_MAX_BYTES = "4MB";
    const store = fakeVercelBlob();

    const response = await restUpload(store, upload(store, { name: "a.txt" }));

    expect(response.status).toBe(503);
    expect(response.body.error).toBe('ACARAJE_UPLOAD_MAX_BYTES must be a positive whole number of bytes, got "4MB".');
    expect((await rest(store).storageConfig()).status).toBe(503);
  });
});

describe("file delivery", () => {
  const publicDir = (() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-blob-drive-public-"));
    dirs.push(dir);
    generateStorage({ provider: "vercel-blob", access: "public" }, "trpc", dir);
    return dir;
  })();

  const signedIn = { requireAuthResponse: async () => ({ session: { user: "admin" } }) };
  const signedOut = { requireAuthResponse: async () => ({ error: { status: 401, body: { error: "Unauthorized" } } }) };

  const fileRoute = (dir: string, store: ReturnType<typeof fakeVercelBlob>, auth: { requireAuthResponse: () => Promise<unknown> } = signedIn) => (query: string) => {
    const url = new URL(`http://panel/api/drive/file?${query}`);
    return loadGeneratedModule(dir, "app/api/drive/file/route.ts", {
      "next/server": nextServerStub,
      "@vercel/blob": store.sdk,
      "@/lib/auth": auth,
    }).GET(Object.assign(new Request(url), { nextUrl: url }));
  };
  const lib = (dir: string, store: ReturnType<typeof fakeVercelBlob>) => loadGeneratedModule(dir, "lib/storage/index.ts", { "@vercel/blob": store.sdk });

  test("a signed-in admin gets a private file's bytes, displayed inline for a safe type", async () => {
    const store = fakeVercelBlob();
    store.seed("docs/notes.txt");

    const response: Response = await fileRoute(restDir, store)("key=docs%2Fnotes.txt");

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("docs/notes.txt");
    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(response.headers.get("content-disposition")).toBe(`inline; filename="notes.txt"; filename*=UTF-8''notes.txt`);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-length")).toBe(String("docs/notes.txt".length));
  });

  test("download=1 sends the file as an attachment, with a non-ASCII name kept", async () => {
    const store = fakeVercelBlob();
    store.seed("docs/relatório.txt");

    const response: Response = await fileRoute(restDir, store)(`key=${encodeURIComponent("docs/relatório.txt")}&download=1`);

    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="relat_rio.txt"; filename*=UTF-8''relat%C3%B3rio.txt`);
  });

  test("HTML is always a download, so an uploaded page never runs in the panel's origin", async () => {
    const store = fakeVercelBlob();
    await store.sdk.put("docs/page.html", Buffer.from("<script>alert(1)</script>"), { contentType: "text/html" });

    const response: Response = await fileRoute(restDir, store)("key=docs%2Fpage.html");

    expect(response.headers.get("content-disposition")).toMatch(/^attachment;/);
  });

  test("without a session the route answers 401 and never reads the store, in tRPC panels too", async () => {
    for (const dir of [restDir, trpcDir]) {
      const store = fakeVercelBlob();
      store.seed("docs/notes.txt");

      const response = await fileRoute(dir, store, signedOut)("key=docs%2Fnotes.txt");

      expect(response.status).toBe(401);
      expect(store.calls).toEqual([]);
    }
  });

  test("a missing file is 404, and a folder or empty key is refused with 400", async () => {
    const store = fakeVercelBlob();
    expect((await fileRoute(restDir, store)("key=docs%2Fnone.txt")).status).toBe(404);
    expect((await fileRoute(restDir, store)("key=docs%2F")).status).toBe(400);
    expect((await fileRoute(restDir, store)("key=")).status).toBe(400);
  });

  test("a private store's listing hands out no file URLs, and files resolve to the panel route", async () => {
    const store = fakeVercelBlob();
    store.seed("docs/a.txt");

    const response = await rest(store).contents("docs");

    expect(response.body.files[0].publicUrl).toBeUndefined();
    expect(await lib(restDir, store).resolveFileUrl("docs/a.txt")).toBe("/api/drive/file?key=docs%2Fa.txt");
    expect(lib(restDir, store).driveFileUrl("docs/a b.txt", { download: true })).toBe("/api/drive/file?key=docs%2Fa+b.txt&download=1");
  });

  test("a public store lists each file's direct URL, which has no token and survives a replace", async () => {
    const store = fakeVercelBlob();
    store.seed("docs/a.txt");
    const router = loadGeneratedModule(publicDir, "server/trpc/routers/drive.ts", {
      "@/server/trpc/init": trpcRouterStub(),
      "@trpc/server": { TRPCError: TRPCErrorStub },
      "@vercel/blob": store.sdk,
    }).driveRouter;

    const before = (await router.contents.call({ prefix: "docs" })).files[0].publicUrl;
    store.overwrite("docs/a.txt", "replaced");
    const after = (await router.contents.call({ prefix: "docs" })).files[0].publicUrl;

    expect(before).toBe("http://blob.test/docs/a.txt");
    expect(after).toBe(before);
    expect(before).not.toMatch(/[?#]|token/i);
    expect(await lib(publicDir, store).resolveFileUrl("docs/a.txt")).toBe(before);
    // The panel route still serves public files too, e.g. for downloads.
    expect((await fileRoute(publicDir, store)("key=docs%2Fa.txt&download=1")).status).toBe(200);
  });

  test("isPrivateStorage tells server features whether files need the signed-in panel", () => {
    expect(lib(restDir, fakeVercelBlob()).isPrivateStorage()).toBe(true);
    expect(lib(publicDir, fakeVercelBlob()).isPrivateStorage()).toBe(false);
  });
});
