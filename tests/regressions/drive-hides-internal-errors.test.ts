import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../../src/steps/generate-storage";
import writeTrpcInit from "../../templates/trpc/server/init";
import { fakeVercelBlob } from "../helpers/fake-vercel-blob";
import { TRPCErrorStub, loadGeneratedModule, nextServerStub, trpcRouterStub } from "../helpers/generated-module";

// Regression (PR #23 audit, finding 6): the file route answered with the storage provider's error
// message, and tRPC's shared internalError() forwarded any unexpected error's message, so server
// diagnostics (hosts, tokens, SQL) reached the browser. Unknown failures must answer a generic
// message; known storage failures keep the message that says what to fix.

const SECRET = "unexpected response from 10.1.2.3 with token=vercel_blob_rw_SECRET";
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function panel(api: "rest" | "trpc") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-drive-errors-${api}-`));
  dirs.push(dir);
  generateStorage({ provider: "vercel-blob", access: "private" }, api, dir);
  return dir;
}
const restDir = panel("rest");
const trpcDir = panel("trpc");
const quiet = () => jest.spyOn(console, "error").mockImplementation(() => undefined);

test("the file route answers an unexpected storage failure with a generic message", async () => {
  const log = quiet();
  const store = fakeVercelBlob();
  store.fail(() => new Error(SECRET));
  const url = new URL("http://panel/api/drive/file?key=docs%2Fa.txt");
  const route = loadGeneratedModule(restDir, "app/api/drive/file/route.ts", {
    "next/server": nextServerStub,
    "@vercel/blob": store.sdk,
    "@/lib/auth": { requireAuthResponse: async () => ({ session: {} }) },
  });

  const response = await route.GET(Object.assign(new Request(url), { nextUrl: url }));

  expect(response.status).toBe(500);
  expect(JSON.stringify(response.body)).not.toContain("10.1.2.3");
  expect(response.body.error).toBe("Failed to read the file");
  expect(log).toHaveBeenCalled(); // still logged on the server
  log.mockRestore();
});

test("every REST drive route keeps unexpected failures generic", async () => {
  const log = quiet();
  const store = fakeVercelBlob();
  store.fail(() => new Error(SECRET));
  const stubs = { "next/server": nextServerStub, "@vercel/blob": store.sdk };
  const get = (route: string, query = "") => {
    const url = new URL(`http://panel/api/drive/${route}${query}`);
    return loadGeneratedModule(restDir, `app/api/drive/${route}/route.ts`, stubs).GET(Object.assign(new Request(url), { nextUrl: url }));
  };
  const form = new FormData();
  form.append("file", new File(["x"], "a.txt"));
  form.append("folderId", "docs/");
  const answers = [
    await get("contents", "?prefix=docs"),
    await get("folders"),
    await loadGeneratedModule(restDir, "app/api/drive/upload/route.ts", stubs).POST(new Request("http://panel/api/drive/upload", { method: "POST", body: form })),
    await loadGeneratedModule(restDir, "app/api/drive/delete/route.ts", stubs).POST(
      new Request("http://panel/api/drive/delete", { method: "POST", body: JSON.stringify({ folders: ["docs/"] }) }),
    ),
  ];
  for (const answer of answers) {
    expect(answer.status).toBe(500);
    expect(JSON.stringify(answer.body)).not.toContain("10.1.2.3");
  }
  log.mockRestore();
});

test("tRPC's internalError answers the fallback, not the error's own message", () => {
  fs.mkdirSync(path.join(trpcDir, "server", "trpc"), { recursive: true });
  fs.writeFileSync(path.join(trpcDir, "server", "trpc", "init.ts"), writeTrpcInit().toString());
  const chain = { use: () => chain };
  const init = loadGeneratedModule(trpcDir, "server/trpc/init.ts", {
    "@trpc/server": { TRPCError: TRPCErrorStub, initTRPC: { context: () => ({ create: () => ({ router: () => ({}), procedure: chain }) }) } },
    "@/lib/auth/require-auth": { requireAuth: async () => ({}), AuthError: class extends Error {} },
  });

  expect(() => init.internalError(new Error(SECRET), "Failed to fetch records")).toThrow(
    expect.objectContaining({ code: "INTERNAL_SERVER_ERROR", message: "Failed to fetch records" }),
  );
  const deliberate = new TRPCErrorStub({ code: "NOT_FOUND", message: "Record not found" });
  expect(() => init.internalError(deliberate, "Failed")).toThrow(deliberate);
});

test("tRPC drive procedures keep known storage messages, and leave unknown ones to internalError", async () => {
  // internalError as the generated init now behaves: the fallback, never the error's message.
  const stub = {
    ...trpcRouterStub(),
    internalError: (_err: unknown, fallback: string) => {
      throw new TRPCErrorStub({ code: "INTERNAL_SERVER_ERROR", message: fallback });
    },
  };
  const router = (store: ReturnType<typeof fakeVercelBlob>) =>
    loadGeneratedModule(trpcDir, "server/trpc/routers/drive.ts", {
      "@/server/trpc/init": stub,
      "@trpc/server": { TRPCError: TRPCErrorStub },
      "@vercel/blob": store.sdk,
    }).driveRouter;

  const unknown = fakeVercelBlob();
  unknown.fail(() => new Error(SECRET));
  await expect(router(unknown).contents.call({ prefix: "" })).rejects.toThrow(expect.objectContaining({ message: "Failed to list contents" }));

  const unreachable = fakeVercelBlob();
  unreachable.fail(() => new TypeError("fetch failed"));
  await expect(router(unreachable).contents.call({ prefix: "" })).rejects.toThrow(/Can't reach the Vercel Blob store/);
});
