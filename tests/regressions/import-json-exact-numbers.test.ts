import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { fakePrisma } from "../helpers/fake-prisma";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";

// Regression (PR #20 audit, finding 3): JSON numbers were read as JavaScript numbers before the
// column's kind was known, so a Decimal like 9007199254740993.01 was already 9007199254740994 when
// validation turned it into text. Decimal and BigInt columns must get the number exactly as the
// file wrote it, in the preview and in the records written.

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

test("Decimal and BigInt values in a JSON file keep every digit through preview and write", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-exact-"));
  tmpDirs.push(dir);
  const base = fs.readFileSync(path.join(__dirname, "..", "sampleDBs", "schema.prisma"), "utf-8");
  fs.writeFileSync(
    path.join(dir, "schema.prisma"),
    `${base}\nmodel Ledger {\n  id     String  @id @default(uuid())\n  amount Decimal @db.Decimal(30, 2)\n  views  BigInt\n}\n`,
  );
  const schema = prismaParser(path.join(dir, "schema.prisma"));
  generateCRUD(schema, "prisma", "rest", dir);

  const fake = fakePrisma({ user: [], category: [], product: [], review: [], ledger: [] });
  const stubs = {
    "next/server": nextServerStub,
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/auth/require-auth": { requireAuthResponse: async () => ({ session: { username: "admin" } }) },
    "@/lib/prisma": { prisma: fake.prisma },
    "@prisma/client": { Prisma: { DbNull: Symbol("DbNull") } },
  };
  const preview = loadGeneratedModule(dir, "app/api/import/[model]/preview/route.ts", stubs);
  const commit = loadGeneratedModule(dir, "app/api/import/[model]/commit/route.ts", stubs);
  const ctx = { params: Promise.resolve({ model: "Ledger" }) };
  const text = '[{"amount": 9007199254740993.01, "views": 9007199254740993}]';
  const form = (fields: Record<string, string>) => {
    const body = new FormData();
    body.set("file", new File([text], "ledger.json"));
    for (const [name, value] of Object.entries(fields)) body.set(name, value);
    return body;
  };

  const shown = await preview.POST(new Request("http://localhost/x", { method: "POST", body: form({}) }), ctx);
  expect(shown.body.validation.rejected).toEqual([]);
  expect(shown.body.validation.validCount).toBe(1);

  const done = await commit.POST(
    new Request("http://localhost/x", {
      method: "POST",
      headers: { "idempotency-key": "33333333-3333-4333-8333-333333333333" },
      body: form({ mappings: JSON.stringify(shown.body.mappings), preview: shown.body.previewToken ?? "" }),
    }),
    ctx,
  );

  expect(done.status).toBe(201);
  expect(fake.created).toEqual([{ model: "ledger", data: { amount: "9007199254740993.01", views: BigInt("9007199254740993") } }]);
});
