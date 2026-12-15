/**
 * Showing selected files in record forms: a stored file is described by HEAD /api/drive/file
 * (metadata only, signed-in, no download) and shown or downloaded through that route; an external
 * URL is loaded by the browser only. Missing and unreachable files keep their reference. The record
 * list shows mapped fields compactly, without reading storage.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { BlobError } from "@vercel/blob";

import { generateStorage } from "../src/steps/generate-storage";
import { generateComponents } from "../src/steps/generate-components";
import writeFilePreview from "../templates/components/routes/crud/fields/file-preview";
import { fakeVercelBlob } from "./helpers/fake-vercel-blob";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-file-preview-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

const signedIn = { requireAuthResponse: async () => ({ session: { user: "admin" } }) };
const signedOut = { requireAuthResponse: async () => ({ error: { status: 401, body: { error: "Unauthorized" } } }) };

describe.each(["private", "public"] as const)("HEAD /api/drive/file on %s Vercel Blob", (access) => {
  const dir = tmpDir(access);
  generateStorage({ provider: "vercel-blob", access }, "rest", dir);

  const head = (store: ReturnType<typeof fakeVercelBlob>, key: string, auth: object = signedIn) => {
    const url = new URL(`http://panel/api/drive/file?key=${encodeURIComponent(key)}`);
    return loadGeneratedModule(dir, "app/api/drive/file/route.ts", { "next/server": nextServerStub, "@vercel/blob": store.sdk, "@/lib/auth": auth }).HEAD(
      Object.assign(new Request(url, { method: "HEAD" }), { nextUrl: url }),
    );
  };

  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  test("describes a stored file from its metadata, without reading its content", async () => {
    const store = fakeVercelBlob();
    store.seed("products/spec.txt");
    const response: Response = await head(store, "products/spec.txt");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/plain");
    expect(response.headers.get("Content-Length")).toBe(String("products/spec.txt".length));
    expect(response.body).toBeNull();
    expect(store.calls.map((call) => call.op)).toEqual(["head"]);
  });

  test("answers 404 for a missing file, an error status when storage fails, and 401 when signed out", async () => {
    const store = fakeVercelBlob();
    expect((await head(store, "products/gone.png")).status).toBe(404);
    store.fail((op) => (op === "head" ? new BlobError("Vercel Blob: Unknown error") : null));
    // Like GET: a provider error the panel doesn't classify is a 500, with no body for HEAD.
    const failed: Response = await head(store, "products/any.png");
    expect(failed.status).toBe(500);
    expect(failed.body).toBeNull();
    expect((await head(fakeVercelBlob(), "products/any.png", signedOut)).status).toBe(401);
  });
});

describe("storedFileStatus", () => {
  const dir = tmpDir("status");
  fs.mkdirSync(path.join(dir, "components"), { recursive: true });
  fs.writeFileSync(path.join(dir, "components", "file-preview.tsx"), writeFilePreview().toString());
  const { storedFileStatus } = loadGeneratedModule(dir, "components/file-preview.tsx", {
    "@/lib/storage/file-url": { driveFileUrl: (key: string) => `/api/drive/file?key=${encodeURIComponent(key)}` },
    // Only storedFileStatus runs here; the rendering modules are inert stand-ins.
    react: { useState: () => [] },
    "react/jsx-runtime": { jsx: () => null, jsxs: () => null, Fragment: null },
    "@tanstack/react-query": { useQuery: () => ({}) },
    "lucide-react": new Proxy({}, { get: () => () => null }),
    "@/components/ui/button": { Button: () => null },
    "@/lib/crud/field-values": { isExternalUrl: () => false, referenceName: (r: string) => r, formatFileSize: String },
  });

  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const answer = (response: Response | Error) => {
    const calls: [string, RequestInit][] = [];
    global.fetch = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      if (response instanceof Error) throw response;
      return response;
    }) as any;
    return calls;
  };

  test("reads type and size from a HEAD request to the panel's file route", async () => {
    const calls = answer(new Response(null, { status: 200, headers: { "Content-Type": "image/png", "Content-Length": "2048" } }));
    expect(await storedFileStatus("products/a b.png")).toEqual({ state: "found", contentType: "image/png", size: 2048 });
    expect(calls).toEqual([["/api/drive/file?key=products%2Fa%20b.png", { method: "HEAD", cache: "no-store" }]]);
  });

  test("tells a missing file from an unreachable or refused one", async () => {
    answer(new Response(null, { status: 404 }));
    expect(await storedFileStatus("x.png")).toEqual({ state: "missing" });
    answer(new Response(null, { status: 503 }));
    expect(await storedFileStatus("x.png")).toEqual({ state: "unavailable", status: 503 });
    answer(new Response(null, { status: 401 }));
    expect(await storedFileStatus("x.png")).toEqual({ state: "unavailable", status: 401 });
    answer(new TypeError("Failed to fetch"));
    expect(await storedFileStatus("x.png")).toEqual({ state: "unavailable", status: null });
  });
});

describe("generated components", () => {
  const dir = tmpDir("components");
  generateComponents("Acaraje", "rest", dir);
  const read = (file: string) => fs.readFileSync(path.join(dir, "components", file), "utf-8");

  test("record forms preview each selected file", () => {
    expect(read("routes/crud/dynamic-form.tsx")).toContain("<FilePreview reference={reference} media={mapping.media} />");
  });

  test("an external URL is loaded by the browser only; stored files go through the signed-in route", () => {
    const preview = read("routes/crud/fields/file-preview.tsx");
    expect(preview).toMatch(/<img\s+src=\{src\}\s+alt=\{name\}\s+loading="lazy"\s+referrerPolicy="no-referrer"/);
    expect(preview).toContain('rel="noopener noreferrer"');
    expect(preview).toContain("driveFileUrl(path, { download: true })");
    expect(preview).not.toMatch(/fetch\(url|fetch\(reference/);
  });

  test("replacing, removing or clearing a reference never deletes or overwrites a stored file", () => {
    const fieldsDir = path.join(dir, "components", "routes", "crud", "fields");
    for (const file of fs.readdirSync(fieldsDir)) {
      const source = fs.readFileSync(path.join(fieldsDir, file), "utf-8");
      expect([file, /useDeleteDrive|deleteSelection|deleteFolder|replaceVersion|method: "DELETE"/.test(source)]).toEqual([file, false]);
    }
  });

  test("the record list shows mapped fields from their values alone", () => {
    const list = read("routes/crud/[model]/index.tsx");
    expect(list).toContain("<MappedCell mapping={fieldMappings[col.key]}");
    expect(list).not.toContain("FilePreview");
    expect(read("routes/crud/[model]/[[api-calls]].tsx")).toContain("modelFieldMappings(exportSource.name)");
  });
});
