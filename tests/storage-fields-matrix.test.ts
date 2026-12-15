/**
 * Mapped storage fields end to end in generated panels, for every provider (MinIO, GCS, Vercel
 * Blob), API layer (REST, tRPC) and ORM (Prisma, Kysely on SQLite). The panel's own lib/storage
 * code runs against an in-memory bucket served through each provider SDK's call shapes
 * (helpers/provider-stores.ts); nothing here stubs lib/storage. Covered per configuration:
 * - create and edit flows with a single and a multiple file field, persisted in order;
 * - server validation of new references (missing file, wrong type), with nothing written;
 * - a storage outage: edits that keep held references still save, new references are refused
 *   as unavailable;
 * - protected retrieval through /api/drive/file (GET and HEAD);
 * - a partial picker upload batch: what fits is stored, a refused type and a taken name are not.
 * Invalid mappings are refused per ORM before anything is generated.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { validateDesignConfig } from "../src/shared/design-config";
import { validateFieldMappings } from "../src/fields/validate";
import { generateCRUD } from "../src/steps/generate-crud";
import { generateStorage } from "../src/steps/generate-storage";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { TRPCErrorStub, loadGeneratedModule, nextServerStub, trpcInitStub, trpcRouterStub } from "./helpers/generated-module";
import { ProviderName, providerStore, ProviderStore } from "./helpers/provider-stores";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

type Api = "rest" | "trpc";
type Orm = "prisma" | "pure-sql";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-storage-matrix-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

const SQL_SCHEMA = `CREATE TABLE "Product" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "coverPath" TEXT,
  "galleryPaths" JSON,
  "specPath" TEXT NOT NULL,
  "accentColor" TEXT
);
`;

const PRISMA_SCHEMA = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Product {
  id           String  @id @default(uuid())
  name         String
  coverPath    String?
  galleryPaths Json    @default("[]")
  specPath     String
  accentColor  String?
}
`;

const MAPPINGS = [
  { model: "Product", field: "coverPath", kind: "file", media: "image", acceptedMimeTypes: ["image/png", "image/jpeg"], maxSizeBytes: 1000 },
  { model: "Product", field: "galleryPaths", kind: "file", media: "image", multiple: true, maxItems: 3 },
  { model: "Product", field: "specPath", kind: "file", media: "document", acceptedMimeTypes: ["application/pdf"] },
  { model: "Product", field: "accentColor", kind: "color" },
];

const STORAGE_SETTINGS: Record<ProviderName, Parameters<typeof generateStorage>[0]> = {
  minio: { provider: "minio" },
  gcs: { provider: "gcs" },
  "vercel-blob": { provider: "vercel-blob", access: "private" },
};

function parse(orm: Orm) {
  const dir = tmpDir("schema");
  if (orm === "prisma") {
    fs.writeFileSync(path.join(dir, "schema.prisma"), PRISMA_SCHEMA);
    return prismaParser(path.join(dir, "schema.prisma"));
  }
  fs.writeFileSync(path.join(dir, "schema.sql"), SQL_SCHEMA);
  return sqlParser(path.join(dir, "schema.sql"), "Sqlite");
}

function design(orm: Orm, mappings: unknown[] = MAPPINGS) {
  const database = orm === "prisma" ? { orm } : { orm, provider: "sqlite" };
  const result = validateDesignConfig({ DATABASE: { config: database }, FIELDS: { config: { mappings } } });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  return result.config.FIELDS.config.mappings;
}

/** The in-memory Prisma delegate the Prisma panels write through. */
function fakePrisma() {
  const rows = new Map<string, Record<string, unknown>>();
  let next = 0;
  const delegate = {
    create: async ({ data }: any) => {
      const row = { id: `p${++next}`, ...data };
      rows.set(row.id, row);
      return row;
    },
    update: async ({ where, data }: any) => {
      const row = { ...rows.get(where.id), ...data };
      rows.set(where.id, row);
      return row;
    },
    findUnique: async ({ where }: any) => rows.get(where.id) ?? null,
  };
  const prisma = { product: delegate, $transaction: async (run: any) => run({ product: delegate, $executeRawUnsafe: async () => 0, $executeRaw: async () => 0 }) };
  return { prisma, delegate, rows };
}

type Saved = { ok: true; record: Record<string, any> } | { ok: false; status: number; fieldIssues: unknown[] };

/** One generated panel's CRUD writes and Drive endpoints, the same shape for REST and tRPC. */
function panel(provider: ProviderName, api: Api, orm: Orm) {
  const schema = parse(orm);
  const dir = tmpDir(`${provider}-${api}-${orm}`);
  generateCRUD(schema, orm, api, dir, design(orm));
  generateStorage(STORAGE_SETTINGS[provider], api, dir);

  const store = providerStore(provider);
  for (const [key, body, type] of [
    ["products/cover.png", "png", "image/png"],
    ["products/huge.png", "x".repeat(2000), "image/png"],
    ["products/a.jpg", "jpg", "image/jpeg"],
    ["products/b.webp", "webp", "image/webp"],
    ["products/c.png", "png2", "image/png"],
    ["docs/spec.pdf", "%PDF", "application/pdf"],
    ["docs/notes.txt", "notes", "text/plain"],
  ]) {
    store.seed(key, body, type);
  }

  const sqlite = orm === "pure-sql" ? createSqliteKysely(SQL_SCHEMA) : null;
  const prisma = orm === "prisma" ? fakePrisma() : null;
  const TRPCError = class extends TRPCErrorStub {
    cause: unknown;
    constructor(opts: any) {
      super(opts);
      this.cause = opts.cause;
    }
  };
  const stubs = {
    ...store.stubs,
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/auth": { requireAuthResponse: async () => ({ session: { user: "admin" } }) },
    "@trpc/server": { TRPCError },
    "@/server/trpc/init": api === "trpc" ? { ...trpcInitStub, ...trpcRouterStub() } : trpcInitStub,
    ...(sqlite ? { "@/lib/db": { db: sqlite.db } } : {}),
    ...(prisma
      ? {
          "@/lib/prisma": { prisma: prisma.prisma },
          "@prisma/client": { Prisma: {} },
          "@/lib/audit/context": {
            withAuditContext: async (_c: unknown, _x: unknown, run: any) => run({ product: prisma.delegate }),
            withAuditEvents: async (_c: unknown, _x: unknown, run: any) => ({ result: await run({ product: prisma.delegate }), events: [] }),
            AuditEventTooLargeError: class extends Error {},
          },
        }
      : {}),
  };
  const load = (file: string, extra: Record<string, unknown> = {}) => loadGeneratedModule(dir, file, { ...stubs, ...extra });

  const restSave = (response: { status: number; body: any }): Saved =>
    response.status < 300 ? { ok: true, record: response.body } : { ok: false, status: response.status, fieldIssues: response.body.fieldIssues };
  const trpcSave = async (work: Promise<any>): Promise<Saved> => {
    try {
      return { ok: true, record: await work };
    } catch (err: any) {
      if (!err?.cause?.fieldIssues) throw err;
      return { ok: false, status: err.code === "SERVICE_UNAVAILABLE" ? 503 : 422, fieldIssues: err.cause.fieldIssues };
    }
  };
  const json = (body: unknown) => ({ json: async () => body, headers: new Headers() }) as any;

  async function create(body: Record<string, unknown>): Promise<Saved> {
    if (api === "rest") return restSave(await load("app/api/crud/Product/route.ts").POST(json(body)));
    return trpcSave(load("server/trpc/routers/crud/models/Product.ts").handlers.create(body));
  }
  async function update(id: unknown, body: Record<string, unknown>): Promise<Saved> {
    if (api === "rest") return restSave(await load("app/api/crud/Product/[id]/route.ts").PUT(json(body), { params: Promise.resolve({ id: String(id) }) }));
    return trpcSave(load("server/trpc/routers/crud/models/Product.ts").handlers.update(String(id), body));
  }
  /** The stored row, with the multiple field read back as a list whatever its column encoding. */
  async function stored(id: unknown) {
    const row: Record<string, any> | undefined = sqlite
      ? await sqlite.db.selectFrom("Product").selectAll().where("id", "=", Number(id)).executeTakeFirst()
      : prisma!.rows.get(String(id));
    if (!row) return undefined;
    return { ...row, galleryPaths: typeof row.galleryPaths === "string" ? JSON.parse(row.galleryPaths) : row.galleryPaths };
  }
  async function count() {
    return sqlite ? (await sqlite.db.selectFrom("Product").select("id").execute()).length : prisma!.rows.size;
  }

  /** GET or HEAD /api/drive/file, signed in or not. */
  function file(method: "GET" | "HEAD", key: string, signedIn = true) {
    const url = new URL(`http://panel/api/drive/file?key=${encodeURIComponent(key)}`);
    const auth = signedIn ? stubs["@/lib/auth"] : { requireAuthResponse: async () => ({ error: { status: 401, body: { error: "Unauthorized" } } }) };
    return load("app/api/drive/file/route.ts", { "@/lib/auth": auth })[method](Object.assign(new Request(url, { method }), { nextUrl: url }));
  }

  /** One picker upload for a field, as { status: "uploaded" | "conflict" } or { error }. */
  async function upload(name: string, body: string, type: string, field: string) {
    const form = new FormData();
    form.append("file", new File([body], name, { type }));
    form.append("folderId", "products/");
    form.append("displayName", name);
    form.append("field", field);
    if (api === "rest") {
      const response = await load("app/api/drive/upload/route.ts").POST(new Request("http://panel/api/drive/upload", { method: "POST", body: form }));
      return response.status === 200 || response.status === 409 ? response.body : { error: response.body.error, httpStatus: response.status };
    }
    try {
      return await load("server/trpc/routers/drive.ts").driveRouter.upload.call(form);
    } catch (err: any) {
      return { error: err.message, code: err.code };
    }
  }

  return { store, create, update, stored, count, file, upload, close: () => sqlite?.close() };
}

/** The id of a record a save created; fails the test when the save was refused. */
function recordId(saved: Saved): unknown {
  if (!saved.ok) throw new Error(`the save was refused: ${JSON.stringify(saved)}`);
  return saved.record.id;
}

const VALID = {
  name: "Lamp",
  coverPath: "products/cover.png",
  galleryPaths: ["products/b.webp", "products/a.jpg"],
  specPath: "docs/spec.pdf",
  accentColor: "#AABBCC",
};

const CONFIGURATIONS: [ProviderName, Api, Orm][] = (["minio", "gcs", "vercel-blob"] as const).flatMap((provider) =>
  (["rest", "trpc"] as const).flatMap((api) => (["prisma", "pure-sql"] as const).map((orm) => [provider, api, orm] as [ProviderName, Api, Orm])),
);

describe.each(CONFIGURATIONS)("%s + %s + %s", (provider, api, orm) => {
  let p: ReturnType<typeof panel>;
  beforeEach(() => {
    p = panel(provider, api, orm);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    p.close();
    jest.restoreAllMocks();
  });

  test("create and edit persist single and multiple file fields, in order", async () => {
    const created = await p.create(VALID);
    expect(created.ok).toBe(true);
    const id = recordId(created);
    expect(await p.stored(id)).toMatchObject({
      coverPath: "products/cover.png",
      galleryPaths: ["products/b.webp", "products/a.jpg"],
      specPath: "docs/spec.pdf",
      accentColor: "#aabbcc",
    });

    const edited = await p.update(id, { coverPath: "products/c.png", galleryPaths: ["products/a.jpg", "products/c.png", "products/b.webp"] });
    expect(edited.ok).toBe(true);
    expect(await p.stored(id)).toMatchObject({ coverPath: "products/c.png", galleryPaths: ["products/a.jpg", "products/c.png", "products/b.webp"] });

    // Clearing the optional single and the multiple field; no stored object is touched.
    expect((await p.update(id, { coverPath: null, galleryPaths: [] })).ok).toBe(true);
    expect(await p.stored(id)).toMatchObject({ coverPath: null, galleryPaths: [] });
    expect(p.store.keys()).toHaveLength(7);
  });

  test("the server refuses missing files and wrong types, and writes nothing", async () => {
    const refused = await p.create({ ...VALID, coverPath: "products/huge.png", galleryPaths: ["products/a.jpg", "products/gone.png"], specPath: "docs/notes.txt" });
    expect(refused).toEqual({
      ok: false,
      status: 422,
      fieldIssues: [
        { field: "coverPath", message: '"products/huge.png" is 2 KB, more than the 1000 B this field accepts' },
        { field: "galleryPaths", index: 1, message: '"products/gone.png" was not found in storage' },
        { field: "specPath", message: '"docs/notes.txt" is text/plain; this field accepts application/pdf' },
      ],
    });
    expect(await p.count()).toBe(0);
  });

  test("during a storage outage, edits that keep held references save; new references are refused as unavailable", async () => {
    const created = await p.create(VALID);
    const id = recordId(created);
    p.store.setDown(true);

    const kept = await p.update(id, { ...VALID, name: "Desk lamp", accentColor: "#112233", galleryPaths: ["products/a.jpg", "products/b.webp"] });
    expect(kept.ok).toBe(true);
    expect(await p.stored(id)).toMatchObject({ name: "Desk lamp", accentColor: "#112233", galleryPaths: ["products/a.jpg", "products/b.webp"] });

    const changed = await p.update(id, { coverPath: "products/c.png" });
    expect(changed).toEqual({ ok: false, status: 503, fieldIssues: [{ field: "coverPath", message: 'Storage couldn\'t be reached to check "products/c.png". Try again.' }] });
    expect(await p.stored(id)).toMatchObject({ coverPath: "products/cover.png" });
  });

  test("stored files are served only to a signed-in session, and HEAD reads metadata alone", async () => {
    const served: Response = await p.file("GET", "docs/spec.pdf");
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("application/pdf");
    expect(await served.text()).toBe("%PDF");

    const described: Response = await p.file("HEAD", "products/cover.png");
    expect([described.status, described.headers.get("Content-Type"), described.headers.get("Content-Length"), described.body]).toEqual([200, "image/png", "3", null]);
    expect((await p.file("HEAD", "products/gone.png")).status).toBe(404);

    expect((await p.file("GET", "docs/spec.pdf", false)).status).toBe(401);
    expect((await p.file("HEAD", "docs/spec.pdf", false)).status).toBe(401);
  });

  test("a partial picker upload stores what fits and leaves refused and taken files alone", async () => {
    const outcomes = [
      await p.upload("new.png", "fresh", "image/png", "Product.coverPath"),
      await p.upload("anim.gif", "gif", "image/gif", "Product.coverPath"),
      await p.upload("cover.png", "other", "image/png", "Product.coverPath"),
    ];
    expect(outcomes[0]).toMatchObject({ status: "uploaded", file: { id: "products/new.png" } });
    expect(outcomes[1]).toMatchObject({ error: '"anim.gif" is image/gif; Product.coverPath accepts image/png, image/jpeg' });
    expect(outcomes[2]).toMatchObject({ status: "conflict", conflict: { key: "products/cover.png" } });

    expect(p.store.body("products/new.png")).toBe("fresh");
    expect(p.store.body("products/cover.png")).toBe("png");
    expect(p.store.keys()).not.toContain("products/anim.gif");

    // The uploaded file is then a valid reference for the record.
    expect((await p.create({ ...VALID, coverPath: "products/new.png" })).ok).toBe(true);
  });
});

describe.each(["prisma", "pure-sql"] as const)("invalid mappings on %s", (orm) => {
  test("are refused before anything is generated", () => {
    const mappings = design(orm, [
      { model: "Product", field: "id", kind: "file", media: "document" },
      { model: "Product", field: "galleryPaths", kind: "color" },
      { model: "Product", field: "missing", kind: "color" },
    ]);
    const result = validateFieldMappings(mappings, parse(orm), { orm, provider: orm === "prisma" ? "postgresql" : "sqlite", excludedModels: [] });
    expect(result.ok).toBe(false);
    const issues = (result as { issues: string[] }).issues;
    expect(issues.map((issue) => issue.split(":")[1].trim())).toEqual(["Product.id", "Product.galleryPaths", "Product.missing"]);
  });
});
