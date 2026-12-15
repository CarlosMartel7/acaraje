/**
 * Mapped fields are checked on every record create and update (lib/crud/field-writes.ts), in REST
 * and tRPC, for both ORMs: a new or changed file reference must exist in storage and meet the
 * field's type, size and count limits; a reference the record already holds is kept as it is, even
 * when its file is gone or storage is down; clearing follows the schema; colors are normalized.
 * The server never fetches an external URL and never writes or deletes a stored object.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { validateDesignConfig } from "../src/shared/design-config";
import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { TRPCErrorStub, loadGeneratedModule, nextServerStub, trpcInitStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-field-writes-${label}-`));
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
  { model: "Product", field: "coverPath", kind: "file", media: "image", allowExternalUrls: true, maxSizeBytes: 1000 },
  { model: "Product", field: "galleryPaths", kind: "file", media: "image", multiple: true, maxItems: 3, acceptedMimeTypes: ["image/*"] },
  { model: "Product", field: "specPath", kind: "file", media: "document", acceptedMimeTypes: ["application/pdf"] },
  { model: "Product", field: "accentColor", kind: "color" },
];

function resolvedMappings(orm: "prisma" | "pure-sql") {
  const database = orm === "prisma" ? { orm } : { orm, provider: "sqlite" };
  const result = validateDesignConfig({ DATABASE: { config: database }, FIELDS: { config: { mappings: MAPPINGS } } });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  return result.config.FIELDS.config.mappings;
}

/** An in-memory store answering fileInfo, and recording every call so tests can see what was checked. */
function fakeStorage() {
  const files = new Map<string, { size: number; contentType: string }>([
    ["products/cover.png", { size: 500, contentType: "image/png" }],
    ["products/huge.png", { size: 5000, contentType: "image/png" }],
    ["products/a.jpg", { size: 10, contentType: "image/jpeg" }],
    ["products/b.webp", { size: 10, contentType: "image/webp" }],
    ["products/c.png", { size: 10, contentType: "image/png" }],
    ["docs/spec.pdf", { size: 10, contentType: "application/pdf" }],
    ["docs/notes.txt", { size: 10, contentType: "text/plain" }],
    ["acaraje/presets/another-installation.json", { size: 100, contentType: "application/json" }],
  ]);
  const state = { files, checked: [] as string[], down: false };
  const storage = {
    async fileInfo(key: string) {
      state.checked.push(key);
      if (state.down) throw new Error("connect ECONNREFUSED 10.0.0.1:9000");
      const file = files.get(key);
      return file ? { ...file, version: "v1", lastModified: new Date(0) } : null;
    },
  };
  return { state, module: { getObjectStorage: () => storage } };
}

const json = (body: unknown) => ({ json: async () => body, headers: new Headers() }) as any;
const params = (id: unknown) => ({ params: Promise.resolve({ id: String(id) }) });

const VALID = {
  name: "Lamp",
  coverPath: "products/cover.png",
  galleryPaths: ["products/b.webp", "products/a.jpg"],
  specPath: "docs/spec.pdf",
  accentColor: "#AABBCC",
};

describe("pure SQL REST routes on a real SQLite database", () => {
  const setup = () => {
    const sqlDir = tmpDir("schema");
    fs.writeFileSync(path.join(sqlDir, "schema.sql"), SQL_SCHEMA);
    const schema = sqlParser(path.join(sqlDir, "schema.sql"), "Sqlite");
    const appDir = tmpDir("sql");
    generateCRUD(schema, "pure-sql", "rest", appDir, resolvedMappings("pure-sql"));
    const { db, close } = createSqliteKysely(SQL_SCHEMA);
    const storage = fakeStorage();
    const stubs = { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema }, "@/lib/storage": storage.module };
    const index = loadGeneratedModule(appDir, "app/api/crud/Product/route.ts", stubs);
    const byId = loadGeneratedModule(appDir, "app/api/crud/Product/[id]/route.ts", stubs);
    const stored = (id: unknown) => db.selectFrom("Product").selectAll().where("id", "=", id as number).executeTakeFirstOrThrow();
    return { index, byId, stored, storage: storage.state, close };
  };

  test("stores valid references in order, the list as JSON text, and the color normalized", async () => {
    const { index, stored, storage, close } = setup();
    try {
      const response = await index.POST(json(VALID));
      expect(response.status).toBe(201);
      expect(await stored(response.body.id)).toMatchObject({
        coverPath: "products/cover.png",
        galleryPaths: '["products/b.webp","products/a.jpg"]',
        specPath: "docs/spec.pdf",
        accentColor: "#aabbcc",
      });
      expect(storage.checked.sort()).toEqual(["docs/spec.pdf", "products/a.jpg", "products/b.webp", "products/cover.png"]);
    } finally {
      close();
    }
  });

  test("refuses a stored-file reference inside the reserved presets folder", async () => {
    const { index, storage, close } = setup();
    try {
      const response = await index.POST(json({ ...VALID, coverPath: "acaraje/presets/another-installation.json" }));
      expect(response.status).toBe(422);
      expect(response.body.fieldIssues).toEqual(expect.arrayContaining([
        expect.objectContaining({ field: "coverPath", message: expect.stringContaining("not available") }),
      ]));
      expect(storage.checked).not.toContain("acaraje/presets/another-installation.json");
    } finally {
      await close();
    }
  });

  test("refuses every invalid value at once, naming each field and item, and writes nothing", async () => {
    const { index, close } = setup();
    try {
      const response = await index.POST(
        json({
          name: "Lamp",
          coverPath: "products/huge.png",
          galleryPaths: ["products/a.jpg", "https://cdn.example.com/x.png", "products/a.jpg", "products/missing.png"],
          specPath: "docs/notes.txt",
          accentColor: "teal",
        }),
      );
      expect(response.status).toBe(422);
      expect(response.body.fieldIssues).toEqual([
        { field: "galleryPaths", message: "holds at most 3 files; remove 1" },
        { field: "accentColor", message: "must be a color written as #RRGGBB" },
        { field: "coverPath", message: '"products/huge.png" is 5 KB, more than the 1000 B this field accepts' },
        { field: "specPath", message: '"docs/notes.txt" is text/plain; this field accepts application/pdf' },
      ]);
      expect(response.body.error).toContain("coverPath:");

      const list = await index.POST(json({ ...VALID, galleryPaths: ["products/a.jpg", "https://cdn.example.com/x.png", "products/a.jpg"] }));
      expect(list.status).toBe(422);
      expect(list.body.fieldIssues).toEqual([
        { field: "galleryPaths", index: 2, message: '"products/a.jpg" is listed more than once' },
        { field: "galleryPaths", index: 1, message: "External URLs aren't allowed in this field; pick a file from Drive" },
      ]);

      const missing = await index.POST(json({ name: "Lamp", galleryPaths: ["products/missing.png"] }));
      expect(missing.body.fieldIssues).toEqual([
        { field: "specPath", message: "is required" },
        { field: "galleryPaths", index: 0, message: '"products/missing.png" was not found in storage' },
      ]);
      expect((await index.GET({ url: "http://panel/api/crud/Product" } as any)).body.total).toBe(0);
    } finally {
      close();
    }
  });

  test("keeps external URLs as entered without fetching them, and refuses signed or credentialed links", async () => {
    const { index, stored, storage, close } = setup();
    try {
      const url = "https://cdn.example.com/images/lamp.png?w=800";
      const response = await index.POST(json({ ...VALID, coverPath: url }));
      expect(response.status).toBe(201);
      expect((await stored(response.body.id)).coverPath).toBe(url);
      expect(storage.checked).not.toContain(url);

      for (const [coverPath, message] of [
        ["https://bucket.s3.amazonaws.com/a.png?X-Amz-Signature=abc&X-Amz-Credential=key", "The URL is a temporary signed link; use a permanent URL, or pick the file from Drive"],
        ["https://user:secret@cdn.example.com/a.png", "The URL must not contain a user name or password"],
      ]) {
        const refused = await index.POST(json({ ...VALID, coverPath }));
        expect(refused.body.fieldIssues).toEqual([{ field: "coverPath", message }]);
      }
    } finally {
      close();
    }
  });

  test("an edit keeps references the record already holds, even when their files are gone", async () => {
    const { index, byId, stored, storage, close } = setup();
    try {
      const { id } = (await index.POST(json(VALID))).body;
      storage.files.delete("products/cover.png");
      storage.files.delete("products/a.jpg");
      storage.checked.length = 0;

      // The form sends every value back; only the name changed.
      const edited = await byId.PUT(json({ ...VALID, name: "Desk lamp" }), params(id));
      expect(edited.status).toBe(200);
      expect(storage.checked).toEqual([]);

      // Reordering and adding to the list checks only the new item; the gone file stays listed.
      const reordered = await byId.PUT(json({ ...VALID, galleryPaths: ["products/a.jpg", "products/c.png", "products/b.webp"] }), params(id));
      expect(reordered.status).toBe(200);
      expect(storage.checked).toEqual(["products/c.png"]);
      expect((await stored(id)).galleryPaths).toBe('["products/a.jpg","products/c.png","products/b.webp"]');

      // A changed reference to a missing file is refused, and the record is left as it was.
      const changed = await byId.PUT(json({ ...VALID, coverPath: "products/missing.png" }), params(id));
      expect(changed.status).toBe(422);
      expect(changed.body.fieldIssues).toEqual([{ field: "coverPath", message: '"products/missing.png" was not found in storage' }]);
      expect((await stored(id)).coverPath).toBe("products/cover.png");
    } finally {
      close();
    }
  });

  test("clears optional fields to null or an empty list and refuses to clear a required one", async () => {
    const { index, byId, stored, close } = setup();
    try {
      const { id } = (await index.POST(json(VALID))).body;
      const cleared = await byId.PUT(json({ coverPath: null, galleryPaths: [], accentColor: "" }), params(id));
      expect(cleared.status).toBe(200);
      expect(await stored(id)).toMatchObject({ coverPath: null, galleryPaths: "[]", accentColor: null, specPath: "docs/spec.pdf" });

      const required = await byId.PUT(json({ specPath: null }), params(id));
      expect(required.status).toBe(422);
      expect(required.body.fieldIssues).toEqual([{ field: "specPath", message: "is required" }]);
    } finally {
      close();
    }
  });

  test("an outage only blocks changed references: other edits still save", async () => {
    const { index, byId, stored, storage, close } = setup();
    try {
      const { id } = (await index.POST(json(VALID))).body;
      storage.down = true;

      expect((await byId.PUT(json({ ...VALID, name: "Floor lamp", accentColor: "#112233" }), params(id))).status).toBe(200);
      expect(await stored(id)).toMatchObject({ name: "Floor lamp", accentColor: "#112233" });

      const changed = await byId.PUT(json({ ...VALID, coverPath: "products/c.png" }), params(id));
      expect(changed.status).toBe(503);
      expect(changed.body.fieldIssues).toEqual([{ field: "coverPath", message: 'Storage couldn\'t be reached to check "products/c.png". Try again.' }]);
      expect(JSON.stringify(changed.body)).not.toContain("ECONNREFUSED");
    } finally {
      close();
    }
  });
});

describe("Prisma", () => {
  const prismaSetup = (api: "rest" | "trpc") => {
    const schemaDir = tmpDir("prisma-schema");
    fs.writeFileSync(path.join(schemaDir, "schema.prisma"), PRISMA_SCHEMA);
    const schema = prismaParser(path.join(schemaDir, "schema.prisma"));
    const appDir = tmpDir(`prisma-${api}`);
    generateCRUD(schema, "prisma", api, appDir, resolvedMappings("prisma"));
    const rows = new Map<string, Record<string, unknown>>();
    const writes: Record<string, unknown>[] = [];
    const delegate = {
      create: async ({ data }: any) => {
        writes.push(data);
        const row = { id: "p1", ...data };
        rows.set("p1", row);
        return row;
      },
      update: async ({ where, data }: any) => {
        writes.push(data);
        const row = { ...rows.get(where.id), ...data };
        rows.set(where.id, row);
        return row;
      },
      findUnique: async ({ where }: any) => rows.get(where.id) ?? null,
    };
    const prisma = { product: delegate, $transaction: async (run: any) => run({ product: delegate, $executeRawUnsafe: async () => 0, $executeRaw: async () => 0 }) };
    const storage = fakeStorage();
    const stubs = {
      "next/server": nextServerStub,
      "@/lib/prisma": { prisma },
      "@prisma/client": { Prisma: {} },
      "@/lib/parsed-schema": { parsedSchema: schema },
      "@/lib/storage": storage.module,
      "@/lib/audit/context": {
        withAuditContext: async (_client: unknown, _ctx: unknown, run: any) => run({ product: delegate }),
        withAuditEvents: async (_client: unknown, _ctx: unknown, run: any) => ({ result: await run({ product: delegate }), events: [] }),
        AuditEventTooLargeError: class extends Error {},
      },
      "@trpc/server": { TRPCError: class extends TRPCErrorStub { cause: unknown; constructor(opts: any) { super(opts); this.cause = opts.cause; } } },
      "@/server/trpc/init": trpcInitStub,
    };
    return { appDir, stubs, writes, rows, storage: storage.state };
  };

  test("REST: hands the multiple field to Prisma as an array, and keeps held references on update", async () => {
    const { appDir, stubs, writes, storage } = prismaSetup("rest");
    const index = loadGeneratedModule(appDir, "app/api/crud/Product/route.ts", stubs);
    const byId = loadGeneratedModule(appDir, "app/api/crud/Product/[id]/route.ts", stubs);

    expect((await index.POST(json(VALID))).status).toBe(201);
    expect(writes[0]).toMatchObject({ galleryPaths: ["products/b.webp", "products/a.jpg"], accentColor: "#aabbcc" });

    storage.files.delete("docs/spec.pdf");
    storage.checked.length = 0;
    expect((await byId.PUT(json({ ...VALID, name: "Desk lamp" }), params("p1"))).status).toBe(200);
    expect(storage.checked).toEqual([]);

    const refused = await byId.PUT(json({ galleryPaths: ["products/a.jpg", "docs/spec.pdf"] }), params("p1"));
    expect(refused.status).toBe(422);
    expect(refused.body.fieldIssues).toEqual([{ field: "galleryPaths", index: 1, message: '"docs/spec.pdf" was not found in storage' }]);
  });

  test("tRPC: a refused write is an UNPROCESSABLE_CONTENT error carrying the field issues", async () => {
    const { appDir, stubs, writes } = prismaSetup("trpc");
    const { handlers } = loadGeneratedModule(appDir, "server/trpc/routers/crud/models/Product.ts", stubs);

    await expect(handlers.create({ ...VALID, accentColor: "nope" })).rejects.toMatchObject({
      code: "UNPROCESSABLE_CONTENT",
      cause: { fieldIssues: [{ field: "accentColor", message: "must be a color written as #RRGGBB" }] },
    });
    expect(writes).toEqual([]);
    await expect(handlers.create(VALID)).resolves.toMatchObject({ galleryPaths: ["products/b.webp", "products/a.jpg"] });
  });
});

describe("tRPC on pure SQL", () => {
  test("a storage outage while checking a changed reference is SERVICE_UNAVAILABLE", async () => {
    const sqlDir = tmpDir("schema");
    fs.writeFileSync(path.join(sqlDir, "schema.sql"), SQL_SCHEMA);
    const schema = sqlParser(path.join(sqlDir, "schema.sql"), "Sqlite");
    const appDir = tmpDir("sql-trpc");
    generateCRUD(schema, "pure-sql", "trpc", appDir, resolvedMappings("pure-sql"));
    const { db, close } = createSqliteKysely(SQL_SCHEMA);
    const storage = fakeStorage();
    try {
      const { handlers } = loadGeneratedModule(appDir, "server/trpc/routers/crud/models/Product.ts", {
        "@/lib/db": { db },
        "@/lib/parsed-schema": { parsedSchema: schema },
        "@/lib/storage": storage.module,
        "@trpc/server": { TRPCError: TRPCErrorStub },
        "@/server/trpc/init": trpcInitStub,
      });
      const created = await handlers.create(VALID);
      expect(created.galleryPaths).toBe('["products/b.webp","products/a.jpg"]');

      storage.state.down = true;
      await expect(handlers.update(String(created.id), { coverPath: "products/c.png" })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
      await expect(handlers.update(String(created.id), { name: "Renamed" })).resolves.toMatchObject({ name: "Renamed" });
    } finally {
      close();
    }
  });
});
