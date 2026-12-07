/**
 * The import preview route (app/api/import/[model]/preview/route.ts), called with real multipart
 * requests: the session check, unknown and non-importable models, the bounded preview with its
 * suggested or edited mappings, and the HTTP status and message for every refused upload.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";

const schema = prismaParser(path.join(__dirname, "sampleDBs", "schema.prisma"));
// A model whose key isn't generated, so nothing can be imported into it.
schema.models.push({
  name: "Country",
  fields: [{ name: "code", type: "String", isRequired: true, isList: false, isId: true, isUnique: false, hasDefault: false, isRelation: false, relationFields: [], attributes: ["@id"], rawLine: "code String @id" }],
  indexes: [],
});

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-preview-"));
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));
generateCRUD(schema, "prisma", "rest", appDir);

const unauthorized = { status: 401, body: { error: "Unauthorized" } };

function loadRoute(authenticated = true) {
  return loadGeneratedModule(appDir, "app/api/import/[model]/preview/route.ts", {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    // No existing records: every delegate's lookup comes back empty.
    "@/lib/prisma": { prisma: new Proxy({}, { get: () => ({ findMany: async () => [] }) }) },
    "@prisma/client": { Prisma: { DbNull: Symbol("DbNull") } },
    "@/lib/auth/require-auth": {
      requireAuthResponse: async () => (authenticated ? { session: { username: "admin" } } : { error: unauthorized }),
    },
  });
}

function upload(fileName: string, text: string, fields: Record<string, string> = {}): Request {
  const form = new FormData();
  form.set("file", new File([text], fileName));
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return new Request("http://localhost/api/import/x/preview", { method: "POST", body: form });
}

async function preview(model: string, req: Request, authenticated = true) {
  return loadRoute(authenticated).POST(req, { params: Promise.resolve({ model }) });
}

const usersCsv = ["id,email,name,role", ...Array.from({ length: 7 }, (_, i) => `${i},user${i}@example.com,User ${i},BUYER`)].join("\n");

afterEach(() => {
  delete process.env.ACARAJE_IMPORT_MAX_BYTES;
  delete process.env.ACARAJE_IMPORT_MAX_ROWS;
});

test("previews a file: columns, five sample rows, suggested mappings and the model's columns", async () => {
  const res = await preview("User", upload("users.csv", usersCsv));

  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({
    model: "User",
    fileName: "users.csv",
    format: "csv",
    rowLabel: "Row",
    rowCount: 7,
    columns: ["id", "email", "name", "role"],
    mappings: [
      { column: "id", target: null, note: "Primary key: generated when the record is created" },
      { column: "email", target: { field: "email" } },
      { column: "name", target: { field: "name" } },
      { column: "role", target: { field: "role" } },
    ],
    limits: { maxBytes: 2097152, maxRows: 10000 },
  });
  expect(res.body.sampleRows).toHaveLength(5);
  expect(res.body.sampleRows[0]).toEqual({ number: 2, values: { id: "0", email: "user0@example.com", name: "User 0", role: "BUYER" } });
  expect(res.body.fields.map((f: any) => f.name)).toEqual(["email", "name", "role"]);
  expect(res.body.skipped.map((s: any) => s.name)).toEqual(["id", "createdAt"]);
});

test("uses the dialog's edited mappings instead of suggesting", async () => {
  const mappings = JSON.stringify([
    { column: "email", target: { field: "email" } },
    { column: "name", target: null },
  ]);
  const res = await preview("user", upload("users.csv", usersCsv, { mappings }));

  expect(res.status).toBe(200);
  expect(res.body.model).toBe("User");
  expect(res.body.mappings).toEqual([
    { column: "id", target: null },
    { column: "email", target: { field: "email" } },
    { column: "name", target: null },
    { column: "role", target: null },
  ]);
});

test("previews JSON records with their structured values", async () => {
  const res = await preview("User", upload("users.json", '[{"email":"a@b.co","name":"Ada","tags":["x"]}]'));

  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ format: "json", rowLabel: "Record", rowCount: 1, columns: ["email", "name", "tags"] });
  expect(res.body.sampleRows[0]).toEqual({ number: 1, values: { email: "a@b.co", name: "Ada", tags: ["x"] } });
});

test("refuses edited mappings the model can't take", async () => {
  const bad = await preview("User", upload("users.csv", usersCsv, { mappings: JSON.stringify([{ column: "id", target: { field: "id" } }]) }));
  expect(bad).toEqual({ status: 400, body: { error: '"id" can\'t be imported into id: Primary key: generated when the record is created.' } });

  const notJson = await preview("User", upload("users.csv", usersCsv, { mappings: "[" }));
  expect(notJson).toEqual({ status: 400, body: { error: "The mappings aren't valid JSON." } });
});

test("requires a session", async () => {
  expect(await preview("User", upload("users.csv", usersCsv), false)).toBe(unauthorized);
});

test("refuses unknown models and models nothing can be imported into", async () => {
  expect(await preview("Nope", upload("users.csv", usersCsv))).toEqual({ status: 404, body: { error: 'Unknown model "Nope"' } });

  const country = await preview("Country", upload("c.csv", "code\nPT\n"));
  expect(country.status).toBe(409);
  expect(country.body.error).toMatch(/^Records can't be imported into Country: The primary key \(code\) isn't generated/);
});

describe("refused uploads", () => {
  test("a file over the configured size limit is refused while it is being read (413)", async () => {
    process.env.ACARAJE_IMPORT_MAX_BYTES = "1024";
    const big = "email\n" + "x@example.com\n".repeat(30000); // ~420 KB, over the 1 KB limit plus form overhead
    const res = await preview("User", upload("big.csv", big));
    expect(res).toEqual({
      status: 413,
      body: { error: "The file is larger than 1 KB, the import limit. Split it into smaller files.", code: "FILE_TOO_LARGE" },
    });
  });

  test("a file just over the limit is refused by its own size (413)", async () => {
    process.env.ACARAJE_IMPORT_MAX_BYTES = "1024";
    const res = await preview("User", upload("big.csv", "email\n" + "x".repeat(1100)));
    expect(res.status).toBe(413);
    expect(res.body.code).toBe("FILE_TOO_LARGE");
  });

  test("a declared Content-Length over the limit is refused before the body is read", async () => {
    process.env.ACARAJE_IMPORT_MAX_BYTES = "1024";
    const req = upload("users.csv", usersCsv);
    const declared = new Request(req.url, {
      method: "POST",
      headers: { "content-type": req.headers.get("content-type")!, "content-length": String(10 * 1024 * 1024) },
      body: new ReadableStream({ pull: () => { throw new Error("the body must not be read"); } }),
      duplex: "half",
    } as RequestInit);
    const res = await preview("User", declared);
    expect(res.status).toBe(413);
  });

  test("a file over the configured row limit (413)", async () => {
    process.env.ACARAJE_IMPORT_MAX_ROWS = "3";
    const res = await preview("User", upload("users.csv", usersCsv));
    expect(res).toEqual({
      status: 413,
      body: { error: "The file has more than 3 rows, the import limit. Split it into smaller files.", code: "TOO_MANY_ROWS" },
    });
  });

  test("an unsupported file type (415)", async () => {
    const res = await preview("User", upload("users.xlsx", "x"));
    expect(res).toEqual({ status: 415, body: { error: "Only UTF-8 .csv and .json files can be imported.", code: "UNSUPPORTED_FORMAT" } });
  });

  test("a malformed or empty file (400)", async () => {
    expect((await preview("User", upload("users.json", "{}"))).body.code).toBe("MALFORMED");
    expect((await preview("User", upload("users.csv", ""))).body.code).toBe("EMPTY_FILE");
  });

  test("a request without a file, or not sent as a form (400 / 415)", async () => {
    const form = new FormData();
    form.set("mappings", "[]");
    const noFile = await preview("User", new Request("http://localhost/x", { method: "POST", body: form }));
    expect(noFile).toEqual({ status: 400, body: { error: "Choose a .csv or .json file to import." } });

    const json = await preview("User", new Request("http://localhost/x", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }));
    expect(json).toEqual({ status: 415, body: { error: "Upload the file as multipart/form-data." } });
  });

  test("a misconfigured limit is reported in the server log, and the browser gets a generic 500", async () => {
    process.env.ACARAJE_IMPORT_MAX_ROWS = "many";
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await preview("User", upload("users.csv", usersCsv));
    const logged = errorSpy.mock.calls.map((args) => args.map(String).join(" "));
    errorSpy.mockRestore();

    expect(res).toEqual({ status: 500, body: { error: "The file couldn't be previewed. Try again, or check the server logs." } });
    expect(logged).toEqual([expect.stringContaining('ACARAJE_IMPORT_MAX_ROWS must be a positive whole number, got "many"')]);
  });
});
