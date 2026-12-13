/**
 * Saved Table Presets' persistence (lib/presets/store.ts) through the panel's own endpoints, REST
 * and tRPC, against the generated lib/storage code of a MinIO, GCS or Vercel Blob panel running on
 * an in-memory store (tests/helpers/provider-stores.ts): one shared document per installation,
 * read again before every change, unique names per table, private storage only, bad documents
 * preserved, storage failures reported, and the document protected from Drive.
 */
import fs from "fs";
import path from "path";

import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { generatePresets } from "../src/steps/generate-presets";
import { generateStorage } from "../src/steps/generate-storage";
import { prismaParser } from "../src/steps/prisma-parser";
import { StorageSettings } from "../src/shared/storage";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { TRPCErrorStub, loadGeneratedModule, nextServerStub, trpcRouterStub } from "./helpers/generated-module";
import { ProviderStore, providerStore } from "./helpers/provider-stores";

afterAll(cleanupProjects);

const VIEW = {
  id: "main/ProductStock",
  schema: null,
  name: "ProductStock",
  columns: [
    { name: "name", type: "TEXT", nullable: null },
    { name: "stock", type: "INTEGER", nullable: null },
  ],
  definition: null,
  dependsOn: null,
};

const parsedViews = {
  status: "verified",
  verifiedAt: "2026-12-01T00:00:00.000Z",
  dialect: "sqlite",
  views: [VIEW],
  unavailable: [],
};

type Reply = { status: number; body: any };

class TRPCError extends TRPCErrorStub {
  cause: unknown;
  constructor(opts: { code: string; message?: string; cause?: unknown }) {
    super(opts);
    this.cause = opts.cause;
  }
}

/** A generated panel with its storage; `store` may be shared with another panel. */
function generatePanel(storage: StorageSettings, api: "rest" | "trpc") {
  const dir = generatedProject({ orm: "prisma", api });
  generateRestOfApi(api, dir);
  generateStorage(storage, api, dir);
  generatePresets(api, dir);
  return dir;
}

/**
 * One server process of a panel: its endpoints loaded fresh (nothing cached between processes),
 * the same five calls in both API layers.
 */
function serve(dir: string, api: "rest" | "trpc", store: ProviderStore, options: { signedIn?: boolean } = {}) {
  const schema = prismaParser(path.join(dir, "prisma", "schema.prisma"));
  const signedIn = options.signedIn ?? true;
  const stubs = {
    ...store.stubs,
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/parsed-views": { parsedViews },
    "@/lib/prisma": { prisma: {} },
    "@/lib/auth/require-auth": {
      requireAuthResponse: async () => (signedIn ? { session: { username: "admin" } } : { error: { status: 401, body: { error: "Unauthorized" } } }),
    },
    "@trpc/server": { TRPCError },
    "@/server/trpc/init": trpcRouterStub(),
  };
  const load = (file: string) => loadGeneratedModule(dir, file, stubs);
  const storage = load("lib/storage/index.ts");

  if (api === "rest") {
    const list = load("app/api/presets/route.ts");
    const one = load("app/api/presets/[id]/route.ts");
    const json = (body: unknown) => ({ json: async () => body, url: "http://panel/api/presets" });
    const params = (id: string) => ({ params: Promise.resolve({ id }) });
    return {
      storage,
      list: (source: string): Promise<Reply> => list.GET({ url: "http://panel/api/presets?source=" + encodeURIComponent(source) }),
      create: (body: unknown): Promise<Reply> => list.POST(json(body)),
      update: (id: string, settings: unknown): Promise<Reply> => one.PUT(json({ settings }), params(id)),
      rename: (id: string, name: unknown): Promise<Reply> => one.PUT(json({ name }), params(id)),
      remove: (id: string): Promise<Reply> => one.DELETE(json({}), params(id)),
    };
  }

  const { presetsRouter } = load("server/trpc/routers/presets.ts");
  const STATUS: Record<string, number> = { BAD_REQUEST: 400, NOT_FOUND: 404, CONFLICT: 409, PRECONDITION_FAILED: 412, PAYLOAD_TOO_LARGE: 413, SERVICE_UNAVAILABLE: 503 };
  const call = async (work: () => Promise<unknown>, ok = 200): Promise<Reply> => {
    try {
      return { status: ok, body: await work() };
    } catch (err: any) {
      if (!(err instanceof TRPCError)) throw err;
      return { status: STATUS[err.code] ?? 500, body: { error: err.message, code: (err.cause as any)?.code } };
    }
  };
  return {
    storage,
    list: (source: string) => call(() => presetsRouter.list.call({ source })),
    create: (body: any) => call(() => presetsRouter.create.call(body), 201),
    update: (id: string, settings: unknown) => call(() => presetsRouter.update.call({ id, settings })),
    rename: (id: string, name: unknown) => call(() => presetsRouter.rename.call({ id, name })),
    remove: (id: string) => call(() => presetsRouter.remove.call({ id })),
  };
}

function installationId(dir: string): string {
  return JSON.parse(fs.readFileSync(path.join(dir, "acaraje.installation.json"), "utf-8")).id;
}

const documentKey = (dir: string) => `acaraje/presets/${installationId(dir)}.json`;

const PRODUCT_COLUMNS = ["id", "name", "price", "stock", "status", "sellerId", "categoryId", "createdAt"];

function settings(overrides: Record<string, unknown> = {}) {
  return {
    search: "",
    filters: { type: "group", combinator: "and", children: [{ field: "stock", operator: "lt", value: "5" }] },
    sortField: "price",
    sortOrder: "asc",
    columns: PRODUCT_COLUMNS.map((key) => ({ key, visible: key !== "createdAt" })),
    pageSize: 50,
    ...overrides,
  };
}

describe.each([
  ["minio", "rest"],
  ["gcs", "trpc"],
] as const)("a %s panel (%s)", (provider, api) => {
  const storageSettings: StorageSettings = { provider };

  test("a fresh installation starts with no preset file, and a saved preset is shared with every session", async () => {
    const dir = generatePanel(storageSettings, api);
    const store = providerStore(provider);
    expect(installationId(dir)).toMatch(/^[0-9a-f-]{36}$/);

    const first = serve(dir, api, store);
    expect(await first.list("model:Product")).toEqual({ status: 200, body: { status: "ready", presets: [] } });
    expect(store.keys()).toEqual([]);

    const created = await first.create({ source: "model:Product", name: "  Low stock ", settings: settings() });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ source: "model:Product", name: "Low stock", settings: { pageSize: 50, sortField: "price" } });
    expect(store.keys()).toEqual([documentKey(dir)]);
    expect(JSON.parse(store.body(documentKey(dir))!)).toEqual({ version: 1, presets: [created.body] });

    // Another admin, on another server process.
    const second = serve(dir, api, store);
    expect((await second.list("model:Product")).body.presets).toEqual([created.body]);
    expect((await second.list("model:Order")).body.presets).toEqual([]);
  });

  test("a name taken in the table is refused without touching the existing preset; other tables may reuse it", async () => {
    const dir = generatePanel(storageSettings, api);
    const panel = serve(dir, api, providerStore(provider));
    const original = (await panel.create({ source: "model:Product", name: "Weekly", settings: settings() })).body;

    const again = await panel.create({ source: "model:Product", name: "weekly ", settings: settings({ pageSize: 100 }) });
    expect(again).toEqual({ status: 409, body: { error: 'A preset named "weekly" already exists for Product. Update it, or choose another name.', code: "duplicate-name" } });
    expect((await panel.list("model:Product")).body.presets).toEqual([original]);

    const other = await panel.create({ source: "model:Order", name: "Weekly", settings: settings({ filters: { type: "group", combinator: "and", children: [] }, sortField: "", columns: [] }) });
    expect(other.status).toBe(201);
    // Columns left out are stored, hidden... and Order's default columns are shown when none is.
    expect(other.body.settings.columns.some((c: any) => c.visible)).toBe(true);
  });

  test("updating, renaming and deleting are explicit and re-read the shared document", async () => {
    const dir = generatePanel(storageSettings, api);
    const store = providerStore(provider);
    const a = serve(dir, api, store);
    const b = serve(dir, api, store);
    const weekly = (await a.create({ source: "model:Product", name: "Weekly", settings: settings() })).body;
    // Saved by the other admin after `a` last read the list.
    const daily = (await b.create({ source: "model:Product", name: "Daily", settings: settings() })).body;

    const updated = await a.update(weekly.id, settings({ search: "lamp", pageSize: 20 }));
    expect(updated.status).toBe(200);
    expect(updated.body.settings).toMatchObject({ search: "lamp", pageSize: 20 });
    expect(Date.parse(updated.body.updatedAt)).toBeGreaterThanOrEqual(Date.parse(weekly.updatedAt));
    // The other admin's preset survived the update.
    expect((await b.list("model:Product")).body.presets.map((p: any) => p.name)).toEqual(["Daily", "Weekly"]);

    expect((await a.rename(weekly.id, "DAILY")).status).toBe(409);
    expect((await a.rename(weekly.id, "Monthly")).body.name).toBe("Monthly");
    expect((await a.rename(weekly.id, "")).status).toBe(400);

    expect(await b.remove(daily.id)).toEqual({ status: 200, body: { deleted: daily.id } });
    expect((await a.update(daily.id, settings())).status).toBe(404);
    expect((await a.remove(daily.id)).status).toBe(404);
    expect((await a.list("model:Product")).body.presets.map((p: any) => p.name)).toEqual(["Monthly"]);
  });

  test("settings must fit the table's current columns, filters and page sizes", async () => {
    const dir = generatePanel(storageSettings, api);
    const store = providerStore(provider);
    const panel = serve(dir, api, store);
    const refused = await panel.create({
      source: "model:Product",
      name: "Broken",
      settings: settings({ columns: [{ key: "legacyCode", visible: true }], filters: { type: "group", combinator: "and", children: [{ field: "price", operator: "contains", value: "9" }] } }),
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('The column "legacyCode" is no longer in Product.');
    expect(refused.body.error).toContain('The filter on "price" can no longer be applied');
    expect((await panel.create({ source: "model:Product", name: "Big", settings: settings({ pageSize: 30 }) })).status).toBe(400);
    expect((await panel.create({ source: "model:Ghost", name: "Ghost", settings: settings() })).status).toBe(404);
    // Source keys are canonical.
    expect((await panel.create({ source: "model:product", name: "Lower", settings: settings() })).status).toBe(404);
    expect(store.keys()).toEqual([]);
  });

  test("a Database View gets presets keyed by its id", async () => {
    const dir = generatePanel(storageSettings, api);
    const panel = serve(dir, api, providerStore(provider));
    const view = await panel.create({
      source: "view:main/ProductStock",
      name: "Empty shelves",
      settings: {
        search: "",
        filters: { type: "group", combinator: "and", children: [{ field: "stock", operator: "equals", value: "0" }] },
        sortField: "name",
        sortOrder: "asc",
        columns: [{ key: "stock", visible: true }, { key: "name", visible: true }],
        pageSize: 20,
      },
    });
    expect(view.status).toBe(201);
    expect((await panel.list("view:main/ProductStock")).body.presets.map((p: any) => p.name)).toEqual(["Empty shelves"]);
    expect((await panel.create({ source: "view:main/Missing", name: "x", settings: view.body.settings })).status).toBe(404);
  });

  test.each([
    ["isn't JSON", "{ not json", "invalid-document", "isn't valid JSON"],
    ["breaks the contract", JSON.stringify({ version: 1, presets: [{ id: 1 }] }), "invalid-document", "The preset document is invalid"],
    ["has another format version", JSON.stringify({ version: 7, presets: [] }), "unsupported-version", "format version 7"],
  ])("a document that %s is preserved and blocks every change", async (_label, content, reason, message) => {
    const dir = generatePanel(storageSettings, api);
    const store = providerStore(provider);
    store.seed(documentKey(dir), content, "application/json");
    const panel = serve(dir, api, store);

    const listed = await panel.list("model:Product");
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({ status: "unavailable", reason });
    expect(listed.body.message).toContain(message);

    expect(await panel.create({ source: "model:Product", name: "New", settings: settings() })).toMatchObject({ status: 412, body: { code: "unavailable" } });
    expect((await panel.rename("any", "Name")).status).toBe(412);
    expect((await panel.remove("any")).status).toBe(412);
    expect(store.body(documentKey(dir))).toBe(content);
  });

  test("an unreachable store is reported, and nothing is written", async () => {
    const dir = generatePanel(storageSettings, api);
    const store = providerStore(provider);
    const panel = serve(dir, api, store);
    // The driver's error is logged on the server, never sent.
    const logged = jest.spyOn(console, "error").mockImplementation(() => undefined);
    store.setDown(true);
    const listed = await panel.list("model:Product");
    expect(listed.body).toMatchObject({ status: "unavailable", reason: "storage-unavailable" });
    expect(listed.body.message).not.toContain("10.0.0.1");
    expect((await panel.create({ source: "model:Product", name: "New", settings: settings() })).status).toBe(503);
    store.setDown(false);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
    expect(store.keys()).toEqual([]);
  });

  test("installations sharing a store keep separate preset files", async () => {
    const store = providerStore(provider);
    const one = generatePanel(storageSettings, api);
    const two = generatePanel(storageSettings, api);
    expect(installationId(one)).not.toBe(installationId(two));
    await serve(one, api, store).create({ source: "model:Product", name: "Mine", settings: settings() });
    await serve(two, api, store).create({ source: "model:Product", name: "Yours", settings: settings() });
    expect(store.keys()).toEqual([documentKey(one), documentKey(two)].sort());
    expect((await serve(one, api, store).list("model:Product")).body.presets.map((p: any) => p.name)).toEqual(["Mine"]);
  });

  test("init keeps an installation's id when it runs again", () => {
    const dir = generatePanel(storageSettings, api);
    const id = installationId(dir);
    generateStorage(storageSettings, api, dir);
    expect(installationId(dir)).toBe(id);
  });

  test("Drive can't overwrite or delete the preset file, alone or with a folder holding it", async () => {
    const dir = generatePanel(storageSettings, api);
    const other = generatePanel(storageSettings, api);
    const store = providerStore(provider);
    const panel = serve(dir, api, store);
    await panel.create({ source: "model:Product", name: "Keep", settings: settings() });
    store.seed("acaraje/presets/notes.txt", "notes", "text/plain");
    store.seed(documentKey(other), JSON.stringify({ version: 1, presets: [] }), "application/json");
    const before = store.body(documentKey(dir));
    const { uploadDriveFile, deleteStorageSelection, StorageRequestError } = panel.storage;
    const file = new File(["{}"], `${installationId(dir)}.json`, { type: "application/json" });

    // Every panel using this bucket must keep the whole preset namespace outside Drive.
    const root = await panel.storage.listStorageFolderContents("");
    expect(root.folders.map((folder: any) => folder.id)).not.toContain("acaraje/");
    const presets = await panel.storage.listStorageFolderContents("acaraje");
    expect(presets.folders).toEqual([]);
    expect(presets.files).toEqual([]);
    expect((await panel.storage.serveDriveFile(documentKey(other))).status).toBe(404);
    expect((await panel.storage.describeDriveFile(documentKey(other))).status).toBe(404);
    await expect(panel.storage.createStorageFolder("acaraje/presets", "new")).rejects.toBeInstanceOf(StorageRequestError);
    await expect(panel.storage.resolveFileUrl(documentKey(other))).rejects.toBeInstanceOf(StorageRequestError);

    await expect(uploadDriveFile({ file, folderId: "acaraje/presets" })).rejects.toBeInstanceOf(StorageRequestError);
    await expect(uploadDriveFile({ file, folderId: "acaraje/presets/", replaceVersion: "g1" })).rejects.toThrow("can't be changed or deleted from Drive");
    for (const selection of [
      { files: [documentKey(dir)], folders: [] },
      { files: ["acaraje/presets/notes.txt"], folders: ["acaraje"] },
      { files: [], folders: ["acaraje/presets/"] },
    ]) {
      await expect(deleteStorageSelection(selection)).rejects.toBeInstanceOf(StorageRequestError);
    }
    expect(store.body(documentKey(dir))).toBe(before);
    expect(store.body("acaraje/presets/notes.txt")).toBe("notes");

    await expect(deleteStorageSelection({ files: ["acaraje/presets/notes.txt", documentKey(other)], folders: [] })).rejects.toBeInstanceOf(StorageRequestError);
    expect(store.keys().sort()).toEqual([documentKey(dir), documentKey(other), "acaraje/presets/notes.txt"].sort());
  });
});

test("presets are unavailable on a public store, and nothing is stored there", async () => {
  const dir = generatePanel({ provider: "vercel-blob", access: "public" }, "rest");
  const store = providerStore("vercel-blob");
  const panel = serve(dir, "rest", store);
  const listed = await panel.list("model:Product");
  expect(listed.body).toMatchObject({ status: "unavailable", reason: "public-storage" });
  expect((await panel.create({ source: "model:Product", name: "New", settings: settings() })).status).toBe(503);
  expect(store.keys()).toEqual([]);
});

test("a private Vercel Blob store keeps presets", async () => {
  const dir = generatePanel({ provider: "vercel-blob", access: "private" }, "rest");
  const store = providerStore("vercel-blob");
  const previous = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_test_token";
  try {
    const panel = serve(dir, "rest", store);
    expect((await panel.create({ source: "model:Product", name: "Blob", settings: settings() })).status).toBe(201);
    expect((await serve(dir, "rest", store).list("model:Product")).body.presets.map((p: any) => p.name)).toEqual(["Blob"]);
    store.seed("acaraje/presets/another-installation.json", JSON.stringify({ version: 1, presets: [] }), "application/json");
    expect((await panel.storage.listStorageFolderContents("")).folders.map((folder: any) => folder.id)).not.toContain("acaraje/");
    expect((await panel.storage.serveDriveFile("acaraje/presets/another-installation.json")).status).toBe(404);
    await expect(panel.storage.createStorageFolder("acaraje/presets", "new")).rejects.toThrow("can't be changed or deleted from Drive");
    await expect(panel.storage.uploadDriveFile({ file: new File(["x"], "x.txt"), folderId: "acaraje/presets" })).rejects.toThrow("can't be changed or deleted from Drive");
    await expect(panel.storage.deleteStorageSelection({ files: ["acaraje/presets/another-installation.json"], folders: [] })).rejects.toThrow("can't be changed or deleted from Drive");
  } finally {
    if (previous === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = previous;
  }
});

test("the REST endpoints need a signed-in session", async () => {
  const dir = generatePanel({ provider: "minio" }, "rest");
  const store = providerStore("minio");
  const panel = serve(dir, "rest", store, { signedIn: false });
  expect((await panel.list("model:Product")).status).toBe(401);
  expect((await panel.create({ source: "model:Product", name: "x", settings: settings() })).status).toBe(401);
  expect((await panel.rename("id", "x")).status).toBe(401);
  expect((await panel.remove("id")).status).toBe(401);
  expect(store.keys()).toEqual([]);
});
