/**
 * Regression (PR #18 audit): an unexpected export failure must not show internal details to the
 * browser. The route returned the underlying error's message, and driver errors can carry
 * connection strings, hosts or SQL. Unexpected failures now get a generic message, logged in full
 * on the server, while expected refusals keep their structured message.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";
import { prismaClientStub } from "../helpers/prisma-export-stub";

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-export-internal-errors-"));
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));

const schema = prismaParser(path.join(__dirname, "..", "sampleDBs", "schema.prisma"));
generateCRUD(schema, "prisma", "rest", appDir);

const DIAGNOSTIC = "connect ECONNREFUSED postgres://admin:s3cret@db.internal:5432/shop (SELECT \"passwordHash\" FROM \"User\")";

function route(delegate: Record<string, unknown>) {
  return loadGeneratedModule(appDir, "app/api/export/[model]/route.ts", {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/auth/require-auth": { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) },
    "@/lib/prisma": { prisma: prismaClientStub({ user: delegate }).client },
  });
}

const post = (r: any, body: unknown) => r.POST({ json: async () => body }, { params: Promise.resolve({ model: "User" }) });

let logged: jest.SpyInstance;
beforeEach(() => {
  logged = jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => logged.mockRestore());

test.each([
  ["a preview", { format: "csv", preview: true }],
  ["a download", { format: "csv" }],
])("%s that fails unexpectedly answers a generic error and logs the diagnostic on the server", async (_case, body) => {
  const failing = { count: async () => Promise.reject(new Error(DIAGNOSTIC)), findMany: async () => [] };

  const res = await post(route(failing), body);

  expect(res.status).toBe(500);
  expect(res.body).toEqual({ error: "Export failed. Try again, or check the server logs.", code: "failed" });
  expect(JSON.stringify(res.body)).not.toMatch(/s3cret|db\.internal|ECONNREFUSED|SELECT/);
  expect(logged).toHaveBeenCalledWith("Export failed:", expect.objectContaining({ message: DIAGNOSTIC }));
});

test("an expected refusal keeps its structured message", async () => {
  const many = { count: async () => 1_000_000, findMany: async () => [] };

  const res = await post(route(many), { format: "csv" });

  expect(res.status).toBe(422);
  expect(res.body).toMatchObject({ code: "row-limit", details: { matching: 1_000_000 } });
  expect(res.body.error).toMatch(/1,000,000 records match/);
  expect(logged).not.toHaveBeenCalled();
});
