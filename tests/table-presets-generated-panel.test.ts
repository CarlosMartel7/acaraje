/**
 * Saved Table Presets in generated panels, end to end: for Prisma and pure-SQL panels, through REST
 * and tRPC, presets of a model's table and of a Database View are saved in the panel's storage by
 * one session and applied by another, and what the table then sends is exported by the panel's own
 * export routes (models: /api/export/[model], views: /api/views/export). Views are read from a real
 * SQLite database (node:sqlite) in both ORMs; model rows too in pure-SQL panels, while Prisma panels
 * read them through a recording client. Covers empty sources, a preset repaired after a view lost a
 * column, the preset file protected from Drive, a corrupted preset file, and exports that keep
 * working while the store is down.
 */
import fs from "fs";
import path from "path";

import { normalizeCatalog } from "../src/metadata/catalog";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { generatePresets } from "../src/steps/generate-presets";
import { generateStorage } from "../src/steps/generate-storage";
import { ApiLayer } from "../src/shared/api-layer";
import writeParsedViews from "../templates/lib/parsed-views";
import { CATALOG_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-catalog";
import { sqliteCatalogOutput } from "./helpers/catalog-script";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { TRPCErrorStub, loadGeneratedModule, nextServerStub, trpcRouterStub } from "./helpers/generated-module";
import { prismaClientStub, recordingDelegate } from "./helpers/prisma-export-stub";
import { ProviderStore, providerStore } from "./helpers/provider-stores";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

afterAll(cleanupProjects);

type Orm = "prisma" | "pure-sql";

const TABLES = `
CREATE TABLE "Customer" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "email" TEXT NOT NULL,
  "tier" TEXT NOT NULL,
  "credit" INTEGER NOT NULL
);
`;

const PRISMA_SCHEMA = `
datasource db {
  provider = "sqlite"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model Customer {
  id     Int    @id @default(autoincrement())
  email  String
  tier   String
  credit Int
}
`;

const CUSTOMERS = [
  { id: 1, email: "ana@example.com", tier: "gold", credit: 10 },
  { id: 2, email: "bo@example.com", tier: "basic", credit: 0 },
  { id: 3, email: "cy@example.com", tier: "gold", credit: 25 },
  { id: 4, email: "di@example.com", tier: "basic", credit: 5 },
];

const ROWS = `INSERT INTO "Customer" VALUES ${CUSTOMERS.map((c) => `(${c.id}, '${c.email}', '${c.tier}', ${c.credit})`).join(", ")};`;

const VIEWS = `
CREATE VIEW "CustomerDirectory" AS SELECT "tier", "email", "credit" FROM "Customer";
CREATE VIEW "Nobody" AS SELECT "email" FROM "Customer" WHERE 0 = 1;
`;

// CustomerDirectory after `credit` was dropped from it outside the panel.
const NARROWER = `
CREATE VIEW "CustomerDirectory" AS SELECT "tier", "email" FROM "Customer";
CREATE VIEW "Nobody" AS SELECT "email" FROM "Customer" WHERE 0 = 1;
`;

const DIRECTORY = "/CustomerDirectory";
const NOBODY = "/Nobody";

async function snapshotOf(ddl: string): Promise<SchemaMetadata.ViewSnapshot> {
  const output = await sqliteCatalogOutput(ddl);
  const line = output.split("\n").find((candidate) => candidate.startsWith(CATALOG_SCRIPT_RESULT_MARKER))!;
  const normalized = normalizeCatalog("sqlite", JSON.parse(line.slice(CATALOG_SCRIPT_RESULT_MARKER.length)).results);
  if (!normalized.ok) throw new Error(normalized.error);
  return { status: "verified", verifiedAt: "2026-12-12T12:00:00.000Z", dialect: "sqlite", views: normalized.catalog.views, unavailable: [] };
}

/** "@/lib/prisma" for view reads: $queryRawUnsafe over node:sqlite. */
function sqliteQueryRaw(ddl: string) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(":memory:");
  database.exec(ddl);
  return async (query: string, ...params: unknown[]) => database.prepare(query).all(...params);
}

class TRPCError extends TRPCErrorStub {
  cause: unknown;
  constructor(opts: { code: string; message?: string; cause?: unknown }) {
    super(opts);
    this.cause = opts.cause;
  }
}

type Reply = { status: number; body: any };

/** A panel as `acaraje init` leaves it, with MinIO storage, presets and the views of `ddl`. */
function generatePanel(orm: Orm, api: ApiLayer, snapshot: SchemaMetadata.ViewSnapshot): string {
  const dir = generatedProject(orm === "prisma" ? { orm, api, schema: PRISMA_SCHEMA } : { orm, api, schema: TABLES });
  generateRestOfApi(api, dir);
  generateStorage({ provider: "minio" }, api, dir);
  generatePresets(api, dir);
  publishViews(dir, snapshot);
  return dir;
}

function publishViews(dir: string, snapshot: SchemaMetadata.ViewSnapshot): void {
  fs.writeFileSync(path.join(dir, "lib", "parsed-views.ts"), writeParsedViews(snapshot).toString());
}

/**
 * One server process of the panel (modules loaded fresh, so nothing is shared with another
 * session but the store and the database): its preset endpoints, in its API layer, and its exports.
 */
function serve(dir: string, orm: Orm, api: ApiLayer, store: ProviderStore, ddl: string) {
  const customer = recordingDelegate([...CUSTOMERS].filter((c) => c.tier === "gold").sort((a, b) => b.credit - a.credit));
  const client =
    orm === "prisma"
      ? { "@/lib/prisma": { prisma: { ...prismaClientStub({ customer }).client, $queryRawUnsafe: sqliteQueryRaw(ddl) } } }
      : { "@/lib/db": { db: createSqliteKysely(ddl).db } };
  const stubs = {
    ...store.stubs,
    ...client,
    "next/server": nextServerStub,
    "@/lib/auth/require-auth": { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) },
    "@trpc/server": { TRPCError },
    "@/server/trpc/init": trpcRouterStub(),
  };
  const load = (file: string) => loadGeneratedModule(dir, file, stubs);

  let presets: { list: (source: string) => Promise<Reply>; create: (body: unknown) => Promise<Reply> };
  if (api === "rest") {
    const route = load("app/api/presets/route.ts");
    presets = {
      list: (source) => route.GET({ url: "http://panel/api/presets?source=" + encodeURIComponent(source) }),
      create: (body) => route.POST({ json: async () => body, url: "http://panel/api/presets" }),
    };
  } else {
    const { presetsRouter } = load("server/trpc/routers/presets.ts");
    const STATUS: Record<string, number> = { BAD_REQUEST: 400, NOT_FOUND: 404, CONFLICT: 409, PRECONDITION_FAILED: 412, SERVICE_UNAVAILABLE: 503 };
    const call = async (work: () => Promise<unknown>, ok = 200): Promise<Reply> => {
      try {
        return { status: ok, body: await work() };
      } catch (err: any) {
        if (!(err instanceof TRPCError)) throw err;
        return { status: STATUS[err.code] ?? 500, body: { error: err.message } };
      }
    };
    presets = {
      list: (source) => call(() => presetsRouter.list.call({ source })),
      create: (body) => call(() => presetsRouter.create.call(body), 201),
    };
  }

  const modelExport = load("app/api/export/[model]/route.ts");
  const viewExport = load("app/api/views/export/route.ts");
  const text = async (res: any) => (res instanceof Response ? Buffer.from(await res.arrayBuffer()).toString("utf-8").replace(/^﻿/, "") : "");
  return {
    ...presets,
    customer,
    storage: load("lib/storage/index.ts"),
    sources: load("lib/presets/sources.ts"),
    catalog: load("lib/views/catalog.ts"),
    exportModel: async (model: string, body: unknown) => {
      const res = await modelExport.POST({ json: async () => body }, { params: Promise.resolve({ model }) });
      return { status: res.status, text: await text(res), body: res instanceof Response ? null : res.body };
    },
    exportView: async (id: string, body: unknown) => {
      const res = await viewExport.POST({ url: "http://panel/api/views/export?view=" + encodeURIComponent(id), json: async () => body });
      return { status: res.status, text: await text(res), body: res instanceof Response ? null : res.body };
    },
  };
}

/** What a table sends to export once a preset's settings are applied (the shown columns, in order). */
function exportBody(settings: any, format = "csv") {
  return {
    format,
    columns: "visible",
    columnKeys: settings.columns.filter((column: { visible: boolean }) => column.visible).map((column: { key: string }) => column.key),
    filters: settings.filters,
    search: settings.search,
    sortField: settings.sortField || undefined,
    sortOrder: settings.sortOrder,
  };
}

const GOLD = { type: "group", combinator: "and", children: [{ type: "condition", field: "tier", operator: "equals", value: "gold" }] };

function goldSettings(columns: string[], shown: string[]) {
  return {
    search: "",
    filters: GOLD,
    sortField: "credit",
    sortOrder: "desc",
    columns: [...shown, ...columns.filter((key) => !shown.includes(key))].map((key) => ({ key, visible: shown.includes(key) })),
    pageSize: 50,
  };
}

const lines = (text: string) => text.trim().split(/\r?\n/);
const documentKey = (dir: string) => `acaraje/presets/${JSON.parse(fs.readFileSync(path.join(dir, "acaraje.installation.json"), "utf-8")).id}.json`;

let wide: SchemaMetadata.ViewSnapshot;
let narrow: SchemaMetadata.ViewSnapshot;
beforeAll(async () => {
  wide = await snapshotOf(`${TABLES}${VIEWS}`);
  narrow = await snapshotOf(`${TABLES}${NARROWER}`);
});

describe.each([
  ["pure-sql", "rest"],
  ["pure-sql", "trpc"],
  ["prisma", "rest"],
  ["prisma", "trpc"],
] as [Orm, ApiLayer][])("%s + %s", (orm, api) => {
  const ddl = `${TABLES}${ROWS}${VIEWS}`;

  test("a preset saved in one session applies in another, and the export follows it for tables and views", async () => {
    const dir = generatePanel(orm, api, wide);
    const store = providerStore("minio");
    const first = serve(dir, orm, api, store, ddl);
    const model = await first.create({ source: "model:Customer", name: "Gold by credit", settings: goldSettings(["id", "email", "tier", "credit"], ["email", "credit"]) });
    expect(model.status).toBe(201);
    const view = await first.create({ source: `view:${DIRECTORY}`, name: "Gold by credit", settings: goldSettings(["tier", "email", "credit"], ["credit", "email"]) });
    expect(view.status).toBe(201);

    // Another admin, on another server process.
    const second = serve(dir, orm, api, store, ddl);
    const [modelPreset] = (await second.list("model:Customer")).body.presets;
    const [viewPreset] = (await second.list(`view:${DIRECTORY}`)).body.presets;
    expect(modelPreset).toEqual(model.body);
    expect(viewPreset).toEqual(view.body);

    const modelFile = await second.exportModel("Customer", exportBody(modelPreset.settings));
    expect(modelFile.status).toBe(200);
    if (orm === "pure-sql") {
      expect(lines(modelFile.text)).toEqual(["email,credit", "cy@example.com,25", "ana@example.com,10"]);
    } else {
      // The recording client returns the gold rows; what matters is what the panel asked for.
      expect(lines(modelFile.text)[0]).toBe("email,credit");
      const [read] = second.customer.calls.findMany;
      expect(Object.keys(read.select)).toEqual(expect.arrayContaining(["email", "credit"]));
      expect(JSON.stringify(read.where)).toContain('"gold"');
      expect(read.orderBy[0]).toEqual({ credit: "desc" });
    }

    // A view: every matching row, whatever the page size the preset keeps.
    const viewFile = await second.exportView(DIRECTORY, exportBody(viewPreset.settings));
    expect(viewFile.status).toBe(200);
    expect(lines(viewFile.text)).toEqual(["credit,email", "25,cy@example.com", "10,ana@example.com"]);
  });

  test("an empty source starts with no presets, keeps one, and exports an empty file", async () => {
    const dir = generatePanel(orm, api, wide);
    const store = providerStore("minio");
    const panel = serve(dir, orm, api, store, ddl);
    expect((await panel.list(`view:${NOBODY}`)).body).toEqual({ status: "ready", presets: [] });
    expect(store.keys()).toEqual([]);

    const settings = { search: "x", filters: { type: "group", combinator: "and", children: [] }, sortField: "email", sortOrder: "asc", columns: [{ key: "email", visible: true }], pageSize: 100 };
    expect((await panel.create({ source: `view:${NOBODY}`, name: "Empty", settings })).status).toBe(201);
    expect((await panel.exportView(NOBODY, { ...exportBody(settings), preview: true })).body).toEqual({ matching: 0, limit: 10000 });
    const file = await panel.exportView(NOBODY, exportBody(settings, "json"));
    expect(file.status).toBe(200);
    expect(JSON.parse(file.text)).toEqual([]);
  });

  test("after a view loses a column, its preset is reviewed, repaired, and exports only what is left", async () => {
    const dir = generatePanel(orm, api, wide);
    const store = providerStore("minio");
    const before = serve(dir, orm, api, store, ddl);
    const saved = await before.create({ source: `view:${DIRECTORY}`, name: "Credit", settings: goldSettings(["tier", "email", "credit"], ["email", "credit"]) });
    expect(saved.status).toBe(201);

    // `acaraje views sync` after the view changed in the database.
    publishViews(dir, narrow);
    const narrowDdl = `${TABLES}${ROWS}${NARROWER}`;
    const after = serve(dir, orm, api, store, narrowDdl);
    const [preset] = (await after.list(`view:${DIRECTORY}`)).body.presets;
    expect(preset.settings).toEqual(saved.body.settings);

    const summary = after.catalog.findView(DIRECTORY).summary;
    const check = after.sources.checkPresetSettings(preset.settings, after.sources.viewPresetSource(summary));
    expect(check.issues).toEqual([
      { kind: "column", message: 'The column "credit" is no longer in CustomerDirectory.' },
      { kind: "sort", message: expect.stringContaining("credit") },
    ]);

    // The stale settings are refused rather than exported without the column.
    expect((await after.exportView(DIRECTORY, exportBody(preset.settings))).status).toBe(400);
    const repaired = await after.exportView(DIRECTORY, exportBody(check.settings));
    expect(repaired.status).toBe(200);
    expect(lines(repaired.text)).toEqual(["email", "ana@example.com", "cy@example.com"]);
  });

  test("the preset file is protected from Drive, and a corrupted one is kept as it is while exports go on", async () => {
    const dir = generatePanel(orm, api, wide);
    const store = providerStore("minio");
    const panel = serve(dir, orm, api, store, ddl);
    const settings = goldSettings(["tier", "email", "credit"], ["email"]);
    expect((await panel.create({ source: `view:${DIRECTORY}`, name: "Keep", settings })).status).toBe(201);
    await expect(panel.storage.deleteStorageSelection({ files: [documentKey(dir)], folders: [] })).rejects.toBeInstanceOf(panel.storage.StorageRequestError);
    expect(store.keys()).toEqual([documentKey(dir)]);

    store.seed(documentKey(dir), '{"version": 1, "presets": [', "application/json");
    const listed = await panel.list(`view:${DIRECTORY}`);
    expect(listed.body).toMatchObject({ status: "unavailable", reason: "invalid-document" });
    // Nothing can change until someone corrects the file.
    expect((await panel.create({ source: `view:${DIRECTORY}`, name: "Another", settings })).status).toBe(412);
    expect(store.body(documentKey(dir))).toBe('{"version": 1, "presets": [');

    // The table keeps the settings it has, and exports them.
    expect(lines((await panel.exportView(DIRECTORY, exportBody(settings))).text)).toEqual(["email", "cy@example.com", "ana@example.com"]);
  });

  test("while the store is down, presets are unavailable and the table's export still works", async () => {
    const dir = generatePanel(orm, api, wide);
    const store = providerStore("minio");
    const panel = serve(dir, orm, api, store, ddl);
    const settings = goldSettings(["id", "email", "tier", "credit"], ["email", "credit"]);
    expect((await panel.create({ source: "model:Customer", name: "Gold", settings })).status).toBe(201);

    const logged = jest.spyOn(console, "error").mockImplementation(() => undefined);
    store.setDown(true);
    try {
      expect((await panel.list("model:Customer")).body).toMatchObject({ status: "unavailable", reason: "storage-unavailable" });
      expect((await panel.create({ source: "model:Customer", name: "Other", settings })).status).toBe(503);
      expect((await panel.exportModel("Customer", exportBody(settings))).status).toBe(200);
      expect((await panel.exportView(DIRECTORY, exportBody(goldSettings(["tier", "email", "credit"], ["email"])))).status).toBe(200);
    } finally {
      store.setDown(false);
      logged.mockRestore();
    }
  });
});
