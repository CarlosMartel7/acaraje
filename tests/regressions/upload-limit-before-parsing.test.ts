import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../../src/steps/generate-storage";
import writeTrpcRouteHandler from "../../templates/trpc/server/route-handler";
import { fakeVercelBlob } from "../helpers/fake-vercel-blob";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";

// Regression (PR #23 audit, finding 5): the upload routes parsed the whole multipart body before the
// size check, so ACARAJE_UPLOAD_MAX_BYTES bounded what was stored but not what the server read. Both
// API modes must refuse an oversized body while reading it, and accept a file at the limit.

const LIMIT = 4096;
const ALLOWANCE = 64 * 1024;
// Reading stops at the first chunk past the cap; the runtime's stream may already have pulled one
// more chunk ahead of the reader. Anything near the 1 MiB body would mean it was read whole.
const MAX_PULLED = LIMIT + ALLOWANCE + 2 * 16 * 1024;
const dirs: string[] = [];
beforeAll(() => {
  process.env.ACARAJE_UPLOAD_MAX_BYTES = String(LIMIT);
});
afterAll(() => {
  delete process.env.ACARAJE_UPLOAD_MAX_BYTES;
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function panel(api: "rest" | "trpc") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-upload-cap-${api}-`));
  dirs.push(dir);
  generateStorage({ provider: "vercel-blob", access: "private" }, api, dir);
  if (api === "trpc") {
    fs.mkdirSync(path.join(dir, "app", "api", "trpc", "[trpc]"), { recursive: true });
    fs.writeFileSync(path.join(dir, "app", "api", "trpc", "[trpc]", "route.ts"), writeTrpcRouteHandler().toString());
  }
  return dir;
}

// A multipart body 1 MiB long, sent in 16 KiB chunks, recording how many bytes the server pulled.
function hugeUpload(url: string, declareLength: boolean) {
  const total = 1024 * 1024;
  const chunk = new Uint8Array(16 * 1024).fill(120);
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= total) return controller.close();
      pulled += chunk.length;
      controller.enqueue(chunk);
    },
  });
  const headers: Record<string, string> = { "content-type": "multipart/form-data; boundary=x" };
  if (declareLength) headers["content-length"] = String(total);
  const request = new Request(url, { method: "POST", headers, body, duplex: "half" } as RequestInit);
  return { request, pulled: () => pulled };
}

function smallForm(size: number) {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(size).fill(65)], "a.bin"));
  form.append("folderId", "docs/");
  return form;
}

describe("REST upload route", () => {
  const dir = panel("rest");
  const route = () => loadGeneratedModule(dir, "app/api/drive/upload/route.ts", { "next/server": nextServerStub, "@vercel/blob": fakeVercelBlob().sdk });

  test.each([[true], [false]])("refuses an oversized body while reading it (Content-Length declared: %s)", async (declare) => {
    const upload = hugeUpload("http://panel/api/drive/upload", declare);
    const response = await route().POST(upload.request);
    expect(response.status).toBe(413);
    expect(upload.pulled()).toBeLessThanOrEqual(MAX_PULLED);
  });

  test("accepts a file at the limit", async () => {
    const response = await route().POST(new Request("http://panel/api/drive/upload", { method: "POST", body: smallForm(LIMIT) }));
    expect(response.body).toMatchObject({ status: "uploaded" });
  });
});

describe("tRPC route handler", () => {
  const dir = panel("trpc");
  const handled: Request[] = [];
  const handler = () =>
    loadGeneratedModule(dir, "app/api/trpc/[trpc]/route.ts", {
      "@trpc/server/adapters/fetch": { fetchRequestHandler: async ({ req }: { req: Request }) => (handled.push(req), new Response("{}")) },
      "@/server/trpc/root": { appRouter: {} },
      "@/server/trpc/init": { createTRPCContext: () => ({}) },
      "@vercel/blob": fakeVercelBlob().sdk,
    });

  test.each([[true], [false]])("refuses an oversized drive.upload body before tRPC parses it (Content-Length declared: %s)", async (declare) => {
    handled.length = 0;
    const upload = hugeUpload("http://panel/api/trpc/drive.upload", declare);
    const response: Response = await handler().POST(upload.request);
    expect(response.status).toBe(413);
    expect((await response.json()).error.data.code).toBe("PAYLOAD_TOO_LARGE");
    expect(handled).toEqual([]);
    expect(upload.pulled()).toBeLessThanOrEqual(MAX_PULLED);
  });

  test("passes an upload at the limit on to tRPC with its body intact", async () => {
    handled.length = 0;
    const response: Response = await handler().POST(new Request("http://panel/api/trpc/drive.upload", { method: "POST", body: smallForm(LIMIT) }));
    expect(response.status).toBe(200);
    expect(handled).toHaveLength(1);
    expect(((await handled[0].formData()).get("file") as File).size).toBe(LIMIT);
  });
});
