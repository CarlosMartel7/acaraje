/**
 * End-to-end check of Vercel Blob panels, with real dependencies. Opt-in, because every scenario
 * installs a panel's npm dependencies (network), runs `next build`, serves the panel and starts the
 * generated Docker emulator, which takes minutes and needs Docker:
 *
 *   npm run test:blob
 *
 * For each ORM and API layer (Prisma or raw SQL, REST or tRPC; SQLite, so no database server is
 * needed) it runs the real `acaraje init` with Docker and Vercel Blob, starts the emulator from the
 * panel's own docker-compose.yml, builds and serves the panel, and drives Drive over HTTP the way
 * the browser does: sign-in, storage settings, folders, uploads with conflicts and replacement, the
 * upload limit, opening and downloading files (private through the panel, public by direct URL),
 * deletion, persistence across emulator restarts, store failures, and switching the store through
 * .env alone. Private and public access alternate across the combinations, so each is exercised
 * through both ORMs and both API layers.
 *
 * Hosted Blob can't be reached offline. With the read-write tokens of a private and a public test
 * store in ACARAJE_BLOB_HOSTED_PRIVATE_TOKEN and ACARAJE_BLOB_HOSTED_PUBLIC_TOKEN, the hosted smoke
 * checks at the end also run, against the generated storage code: the access modes the emulator
 * doesn't enforce, the store's own refusal of a replace that raced, and rejected credentials.
 * Files they create are deleted afterwards.
 *
 * Emulator fidelity gaps these checks account for (VERCEL_BLOB_EMULATOR_IMAGE, the image generated panels pin):
 * it serves private files without credentials, ignores ifMatch (so panels refuse to replace files
 * on it), reports a taken path on a no-overwrite put as an unknown error, and streams downloads
 * without Content-Length.
 */
import { execFileSync, spawn, ChildProcess } from "child_process";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";

import { generateStorage } from "../../src/steps/generate-storage";
import { VERCEL_BLOB_EMULATOR_IMAGE } from "../../templates/config/docker-compose.yml";
import { BlobAccess } from "../../src/shared/storage";
import { loadGeneratedModule } from "../helpers/generated-module";

const ROOT = path.join(__dirname, "..", "..");
const ENABLED = process.env.npm_lifecycle_event === "test:blob" || process.env.ACARAJE_BLOB_E2E === "1";
const HOSTED: Partial<Record<BlobAccess, string>> = {
  private: process.env.ACARAJE_BLOB_HOSTED_PRIVATE_TOKEN || undefined,
  public: process.env.ACARAJE_BLOB_HOSTED_PUBLIC_TOKEN || undefined,
};
const MINUTES = 60 * 1000;
const EMULATOR = "http://localhost:3100";
const ADMIN = { username: "blobadmin", password: "blob-e2e-password" };

jest.setTimeout(20 * MINUTES);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

type Orm = "prisma" | "pure-sql";
type Api = "rest" | "trpc";

const PRISMA_SCHEMA = `datasource db {
  provider = "sqlite"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model Product {
  id   Int    @id @default(autoincrement())
  name String
}
`;

const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", CI: "1" };

function tmp(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-blob-e2e-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

// Runs a command. A failure carries the end of its output, so a failed `next build` shows why.
function run(file: string, args: string[], cwd: string): string {
  try {
    return execFileSync(file, args, { cwd, encoding: "utf-8", stdio: "pipe", env, maxBuffer: 64 * 1024 * 1024 });
  } catch (error: any) {
    const output = `${error?.stdout ?? ""}${error?.stderr ?? ""}`.split("\n").slice(-40).join("\n");
    throw new Error(`${path.basename(file)} ${args.join(" ")} failed:\n${output}`);
  }
}

// Runs `acaraje init` in `dir` with the given prompt answers and the real child processes.
async function init(dir: string, answers: Record<string, unknown>): Promise<(number | undefined)[]> {
  jest.resetModules();
  jest.doMock("@clack/prompts", () => ({
    group: async () => answers,
    intro: () => undefined,
    outro: () => undefined,
    cancel: () => undefined,
    log: { step: () => undefined, success: () => undefined, info: () => undefined, warn: () => undefined },
  }));
  const exitCodes: (number | undefined)[] = [];
  const exit = jest.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exitCodes.push(code);
    throw new Error(`process.exit(${code})`);
  }) as never);
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    await require(path.join(ROOT, "src", "commands", "init")).default({});
  } catch (error) {
    if (!String(error).includes("process.exit(")) throw error;
  } finally {
    process.chdir(cwd);
    exit.mockRestore();
  }
  return exitCodes;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitFor(url: string, what: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(`${what} did not answer within a minute`);
}

// `next start` reads .env when it starts, so a changed .env needs a new panel process.
async function startPanel(dir: string): Promise<{ base: string; stop: () => Promise<void> }> {
  const port = await freePort();
  const base = `http://localhost:${port}`;
  const child: ChildProcess = spawn(path.join(dir, "node_modules", ".bin", "next"), ["start", "-p", String(port)], { cwd: dir, env, stdio: "ignore" });
  await waitFor(`${base}/login`, "the panel");
  return {
    base,
    stop: () =>
      new Promise((resolve) => {
        child.once("exit", () => resolve());
        child.kill();
      }),
  };
}

// The generated emulator, from the panel's own docker-compose.yml.
function compose(dir: string, project: string, ...args: string[]): string {
  return run("docker", ["compose", "-p", project, "-f", path.join(dir, "docker-compose.yml"), ...args], dir);
}

function setEnv(dir: string, edit: (lines: string[]) => string[]): void {
  const file = path.join(dir, ".env");
  fs.writeFileSync(file, edit(fs.readFileSync(file, "utf-8").split("\n")).join("\n"));
}

type Answer = { status: number; body: any; headers: Headers; text: string };

/** One signed-in browser session, calling Drive through REST routes or tRPC procedures. */
function drive(base: string, api: Api) {
  let cookies: string[] = [];
  const send = async (pathname: string, init: { method?: string; json?: unknown; form?: FormData } = {}): Promise<Answer> => {
    const headers: Record<string, string> = { origin: base, cookie: cookies.join("; ") };
    if (init.json !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${base}${pathname}`, {
      method: init.method ?? (init.json !== undefined || init.form ? "POST" : "GET"),
      redirect: "manual",
      headers,
      body: init.form ?? (init.json === undefined ? undefined : JSON.stringify(init.json)),
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";");
      const name = pair.split("=")[0];
      cookies = [...cookies.filter((cookie) => !cookie.startsWith(`${name}=`)), pair];
    }
    const text = await response.text();
    let body: any = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: a file.
    }
    return { status: response.status, body, headers: response.headers, text };
  };

  // A tRPC answer reduced to what the REST route would have answered: status and data or error.
  const trpcQuery = async (procedure: string, input?: unknown) =>
    fromTrpc(await send(`/api/trpc/drive.${procedure}${input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify(input))}`}`));
  const trpcMutation = async (procedure: string, input: unknown) => fromTrpc(await send(`/api/trpc/drive.${procedure}`, input instanceof FormData ? { form: input } : { json: input }));
  const fromTrpc = (answer: Answer): Answer =>
    answer.body?.result ? { ...answer, body: answer.body.result.data } : { ...answer, body: { error: answer.body?.error?.message, code: answer.body?.error?.data?.code } };

  const uploadForm = (name: string, body: string | Uint8Array<ArrayBuffer>, folderId: string, replaceVersion?: string) => {
    const form = new FormData();
    form.append("file", new File([body], name, { type: "text/plain" }));
    form.append("folderId", folderId);
    form.append("displayName", name);
    if (replaceVersion) form.append("replaceVersion", replaceVersion);
    return form;
  };

  return {
    signIn: () => send("/api/auth/login", { json: ADMIN }),
    file: (key: string, download = false) => send(`/api/drive/file?key=${encodeURIComponent(key)}${download ? "&download=1" : ""}`),
    storageConfig: () => (api === "rest" ? send("/api/drive/storage-config") : trpcQuery("storageConfig")),
    folders: () => (api === "rest" ? send("/api/drive/folders") : trpcQuery("folders")),
    contents: (prefix: string) => (api === "rest" ? send(`/api/drive/contents?prefix=${encodeURIComponent(prefix)}`) : trpcQuery("contents", { prefix })),
    createFolder: (name: string, parentId?: string) => (api === "rest" ? send("/api/drive/folders", { json: { name, parentId } }) : trpcMutation("createFolder", { name, parentId })),
    upload: (name: string, body: string | Uint8Array<ArrayBuffer>, folderId: string, replaceVersion?: string) =>
      api === "rest" ? send("/api/drive/upload", { form: uploadForm(name, body, folderId, replaceVersion) }) : trpcMutation("upload", uploadForm(name, body, folderId, replaceVersion)),
    deleteSelection: (selection: { files?: string[]; folders?: string[] }) =>
      api === "rest" ? send("/api/drive/delete", { json: selection }) : trpcMutation("deleteSelection", { files: selection.files ?? [], folders: selection.folders ?? [] }),
  };
}

/** The panel's answer for an upload, the same in both layers: uploaded, or the conflict. */
function uploaded(answer: Answer) {
  return answer.body?.status === "uploaded" ? answer.body.file : null;
}

// The version a conflict answer carries (REST: 409; tRPC: a { status: "conflict" } result).
function conflictVersion(answer: Answer): string {
  expect(answer.body?.status).toBe("conflict");
  return answer.body.conflict.version;
}

const COMBINATIONS: [Orm, Api, BlobAccess][] = [
  ["prisma", "rest", "private"],
  ["prisma", "trpc", "public"],
  ["pure-sql", "rest", "public"],
  ["pure-sql", "trpc", "private"],
];

(ENABLED ? describe : describe.skip).each(COMBINATIONS)("Vercel Blob panel end to end (%s + %s, %s store)", (orm, api, access) => {
  const project = `acaraje-blob-e2e-${orm}-${api}`.replace(/[^a-z0-9-]/g, "");
  let dir = "";

  afterAll(() => {
    if (dir) compose(dir, project, "down", "-v");
  });

  test("init with Docker gives an offline Drive, and the store is switched through .env alone", async () => {
    dir = tmp(`${orm}-${api}`);
    if (orm === "prisma") {
      fs.mkdirSync(path.join(dir, "prisma"));
      fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), PRISMA_SCHEMA);
    } else {
      fs.mkdirSync(path.join(dir, "database"));
      fs.writeFileSync(path.join(dir, "database", "schema.sql"), fs.readFileSync(path.join(ROOT, "tests", "sampleDBs", "schema.sqlite.sql"), "utf-8"));
    }
    fs.writeFileSync(
      path.join(dir, "acaraje-design.json"),
      JSON.stringify({
        PANEL: { config: { api, docker: true } },
        DATABASE: { config: orm === "prisma" ? { orm } : { orm, provider: "sqlite" } },
        STORAGE: { config: { provider: "vercel-blob", access } },
      }),
    );

    expect(await init(dir, { useDesignFile: true, ...ADMIN })).toEqual([]);
    const dotenv = fs.readFileSync(path.join(dir, ".env"), "utf-8");
    expect(dotenv).toContain("BLOB_READ_WRITE_TOKEN=vercel_blob_rw_emulator_local");
    expect(dotenv).toContain(`VERCEL_BLOB_API_URL=${EMULATOR}/api/blob`);
    run(path.join(dir, "node_modules", ".bin", "next"), ["build"], dir);

    compose(dir, project, "up", "-d", "vercel-blob");
    await waitFor(EMULATOR, "the Vercel Blob emulator");
    let panel = await startPanel(dir);
    try {
      let browser = drive(panel.base, api);

      // Signed out, Drive and its files are refused.
      expect((await browser.file("docs/report.txt")).status).toBe(401);
      expect((await browser.contents("")).status).toBe(401);
      expect((await browser.signIn()).status).toBe(200);

      // The emulator ignores ifMatch, so the panel offers no replace there.
      expect((await browser.storageConfig()).body).toEqual({ driver: "vercel-blob", access, uploadLimitBytes: 4 * 1024 * 1024, replaceSupported: false });

      // Folders, including an empty one, and a nested upload.
      expect((await browser.createFolder("docs")).body).toMatchObject({ id: "docs/", name: "docs" });
      expect((await browser.createFolder("empty", "docs/")).body).toMatchObject({ id: "docs/empty/" });
      const first = await browser.upload("report.txt", "first version", "docs/");
      expect(uploaded(first)).toMatchObject({ id: "docs/report.txt", name: "report.txt" });

      // The same name again is a conflict, and nothing is overwritten.
      const again = await browser.upload("report.txt", "second version", "docs/");
      expect(again.status).toBe(api === "rest" ? 409 : 200);
      const reviewed = conflictVersion(again);
      expect((await browser.file("docs/report.txt")).text).toBe("first version");

      // The emulator can't refuse a write over a newer version, so every replace is refused,
      // even of the reviewed version; the file is replaced by deleting it and uploading again.
      const replace = await browser.upload("report.txt", "replaced", "docs/", reviewed);
      expect(replace.status).toBe(409);
      expect(replace.body.error).toContain("can't replace a file safely");
      expect((await browser.file("docs/report.txt")).text).toBe("first version");
      expect((await browser.deleteSelection({ files: ["docs/report.txt"] })).status).toBe(200);
      expect(uploaded(await browser.upload("report.txt", "replaced", "docs/"))).toBeTruthy();
      expect((await browser.file("docs/report.txt")).text).toBe("replaced");

      // The upload limit is enforced before anything is stored.
      const tooLarge = await browser.upload("big.bin", new Uint8Array(4 * 1024 * 1024 + 1), "docs/");
      expect(tooLarge.status).toBe(413);
      expect(tooLarge.body.error).toContain("upload limit");

      // Listing hides the empty folder's marker; files open by access mode.
      const listing = (await browser.contents("docs")).body;
      expect(listing.folders).toEqual([{ id: "docs/empty/", name: "empty" }]);
      expect(listing.files.map((f: { name: string }) => f.name)).toEqual(["report.txt"]);
      const opened = await browser.file("docs/report.txt");
      expect(opened.headers.get("content-disposition")).toMatch(/^inline;/);
      expect((await browser.file("docs/report.txt", true)).headers.get("content-disposition")).toMatch(/^attachment;/);
      if (access === "public") {
        const direct: string = listing.files[0].publicUrl;
        expect(direct).toBe(`${EMULATOR}/docs/report.txt`);
        expect(await (await fetch(direct)).text()).toBe("replaced");
      } else {
        expect(listing.files[0].publicUrl).toBeUndefined();
      }

      // Deletion: the root is refused; a folder goes with everything under it, and nothing else.
      expect(uploaded(await browser.upload("keep.txt", "outside", "docs-old/"))).toBeTruthy();
      expect((await browser.deleteSelection({ folders: ["/"] })).status).toBe(400);
      expect((await browser.deleteSelection({ folders: ["docs/"] })).status).toBe(200);
      expect((await browser.contents("docs")).body).toEqual({ folders: [], files: [] });
      expect((await browser.contents("docs-old")).body.files.map((f: { name: string }) => f.name)).toEqual(["keep.txt"]);

      // Files persist across an emulator restart, and across down/up without -v.
      compose(dir, project, "restart", "vercel-blob");
      await waitFor(EMULATOR, "the Vercel Blob emulator");
      expect((await browser.file("docs-old/keep.txt")).text).toBe("outside");
      compose(dir, project, "down");
      // A stopped store is reported as such; the panel keeps running.
      const unreachable = await browser.contents("");
      expect(unreachable.status).toBe(api === "rest" ? 503 : 500);
      expect(unreachable.body.error).toContain("docker compose up -d vercel-blob");
      expect((await fetch(`${panel.base}/login`)).status).toBe(200);
      compose(dir, project, "up", "-d", "vercel-blob");
      await waitFor(EMULATOR, "the Vercel Blob emulator");
      expect((await browser.file("docs-old/keep.txt")).text).toBe("outside");

      // A missing token says which variable to set.
      await panel.stop();
      setEnv(dir, (lines) => lines.map((line) => (line.startsWith("BLOB_READ_WRITE_TOKEN=") ? "BLOB_READ_WRITE_TOKEN=" : line)));
      panel = await startPanel(dir);
      browser = drive(panel.base, api);
      await browser.signIn();
      expect((await browser.folders()).body.error).toContain("set BLOB_READ_WRITE_TOKEN");

      // Pointing VERCEL_BLOB_API_URL at another store, and restarting, is all a switch takes.
      const other = await freePort();
      const otherName = `${project}-other`;
      run("docker", ["run", "-d", "--name", otherName, "-p", `127.0.0.1:${other}:3000`, "-e", `EMULATOR_BASE_URL=http://localhost:${other}`, VERCEL_BLOB_EMULATOR_IMAGE], dir);
      try {
        await waitFor(`http://localhost:${other}`, "the second emulator");
        await panel.stop();
        setEnv(dir, (lines) =>
          lines.map((line) =>
            line.startsWith("BLOB_READ_WRITE_TOKEN=")
              ? "BLOB_READ_WRITE_TOKEN=vercel_blob_rw_emulator_local"
              : line.startsWith("VERCEL_BLOB_API_URL=")
                ? `VERCEL_BLOB_API_URL=http://localhost:${other}/api/blob`
                : line,
          ),
        );
        panel = await startPanel(dir);
        browser = drive(panel.base, api);
        await browser.signIn();
        expect((await browser.contents("docs-old")).body).toEqual({ folders: [], files: [] });
        expect(uploaded(await browser.upload("moved.txt", "on the other store", "docs-old/"))).toBeTruthy();
        expect((await browser.file("docs-old/moved.txt")).text).toBe("on the other store");
      } finally {
        run("docker", ["rm", "-f", otherName], dir);
      }
    } finally {
      await panel.stop();
    }
  });
});

// Hosted Blob: the behaviour the emulator can't show. Runs only with test store tokens.
(ENABLED ? describe : describe.skip).each(["private", "public"] as BlobAccess[])("hosted Vercel Blob smoke check (%s store)", (access) => {
  const token = HOSTED[access];
  (token ? test : test.skip)("access, raced replaces and rejected credentials behave as documented", async () => {
    const dir = tmp(`hosted-${access}`);
    generateStorage({ provider: "vercel-blob", access }, "rest", dir);
    const saved = { token: process.env.BLOB_READ_WRITE_TOKEN, url: process.env.VERCEL_BLOB_API_URL };
    process.env.BLOB_READ_WRITE_TOKEN = token;
    delete process.env.VERCEL_BLOB_API_URL;
    const lib = loadGeneratedModule(dir, "lib/storage/index.ts", {});
    const folder = `acaraje-e2e-${Date.now()}`;
    const key = `${folder}/hosted.txt`;
    const file = (body: string) => new File([body], "hosted.txt", { type: "text/plain" });
    try {
      expect((await lib.uploadDriveFile({ file: file("one"), folderId: folder })).status).toBe("uploaded");
      const conflict = await lib.uploadDriveFile({ file: file("two"), folderId: folder });
      expect(conflict.status).toBe("conflict");

      // The store itself refuses a stale version (ifMatch), without the adapter's own check.
      const storage = lib.getVercelBlobStorage();
      await storage.uploadFile(key, Buffer.from("raced"), { contentType: "text/plain" });
      const { put } = require("@vercel/blob");
      await expect(put(key, Buffer.from("stale"), { access, addRandomSuffix: false, allowOverwrite: true, ifMatch: conflict.conflict.version })).rejects.toThrow(/Precondition/);

      // Private files need credentials; public ones open by their direct URL, which has no token.
      const head = await require("@vercel/blob").head(key);
      const direct = await fetch(head.url);
      if (access === "private") {
        expect(direct.ok).toBe(false);
        expect(await lib.resolveFileUrl(key)).toBe(`/api/drive/file?key=${encodeURIComponent(key)}`);
      } else {
        expect(await direct.text()).toBe("raced");
        expect(await lib.resolveFileUrl(key)).toBe(head.url);
        expect(head.url).not.toMatch(/token/i);
      }
      const opened = await lib.serveDriveFile(key);
      expect(await opened.text()).toBe("raced");

      // Rejected credentials are reported with what to check.
      process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_invalid_0000000000000000";
      await expect(lib.listFolderContents(folder)).rejects.toThrow(/BLOB_READ_WRITE_TOKEN|doesn't exist/);
    } finally {
      process.env.BLOB_READ_WRITE_TOKEN = token;
      await lib.deleteStorageSelection({ files: [], folders: [folder] }).catch(() => undefined);
      process.env.BLOB_READ_WRITE_TOKEN = saved.token;
      if (saved.url === undefined) delete process.env.VERCEL_BLOB_API_URL;
      else process.env.VERCEL_BLOB_API_URL = saved.url;
    }
  });
});
