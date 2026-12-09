/**
 * Regression (found by the Audit Logs end-to-end matrix on real databases): a tRPC Prisma panel
 * handed the id from its input, always text, straight to Prisma. Prisma is type-strict, so for an
 * Int or BigInt key `update({ where: { id: "1" } })` failed and the panel answered "Failed to
 * update record"; reading, deleting and bulk deleting failed the same way. The REST routes convert
 * the id with lib/crud/record-ids.ts, and tRPC now does too.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { fakePrisma } from "../helpers/fake-prisma";
import { loadGeneratedModule, trpcInitStub, TRPCErrorStub } from "../helpers/generated-module";

const SCHEMA = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Gadget {
  id   Int    @id @default(autoincrement())
  name String
}

model Ticket {
  id    BigInt @id @default(autoincrement())
  title String
}

model Note {
  id   String @id @default(uuid())
  body String
}
`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-trpc-prisma-keys-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
fs.writeFileSync(path.join(dir, "schema.prisma"), SCHEMA);
const schema = prismaParser(path.join(dir, "schema.prisma"));
generateCRUD(schema, "prisma", "trpc", dir);

// Beyond Number.MAX_SAFE_INTEGER, so a lossy conversion would reach the wrong record.
const BIG = 9007199254740993n;

function panel() {
  const fake = fakePrisma(
    {
      gadget: [
        { id: 1, name: "Lamp" },
        { id: 2, name: "Desk" },
        { id: 3, name: "Rug" },
      ],
      ticket: [
        { id: BIG, title: "Broken lamp" },
        { id: BIG + 1n, title: "Late order" },
      ],
      note: [
        { id: "n-1", body: "Call back" },
        { id: "n-2", body: "Ship" },
      ],
    },
    { keys: { gadget: "int", ticket: "bigint" } },
  );
  const handlers = (model: string) =>
    loadGeneratedModule(dir, `server/trpc/routers/crud/models/${model}.ts`, {
      "@/lib/prisma": { prisma: fake.prisma },
      "@/lib/parsed-schema": { parsedSchema: schema },
      "@/server/trpc/init": trpcInitStub,
      "@trpc/server": { TRPCError: TRPCErrorStub },
    }).handlers;
  return { fake, handlers };
}

describe.each([
  ["an Int key", "Gadget", "gadget", "name", ["1", "2", "3"]],
  ["a BigInt key beyond the safe integer range", "Ticket", "ticket", "title", [BIG.toString(), (BIG + 1n).toString()]],
  ["a text key", "Note", "note", "body", ["n-1", "n-2"]],
])("tRPC Prisma handlers with %s", (_label, model, table, field, ids) => {
  test("read, update and delete the record the id names", async () => {
    const { fake, handlers } = panel();
    const h = handlers(model);

    expect((await h.get(ids[0]))[field]).toBe(fake.tables()[table][0][field]);
    await h.update(ids[0], { [field]: "Edited" });
    expect(fake.tables()[table][0][field]).toBe("Edited");
    await h.delete(ids[0]);
    expect(fake.tables()[table].map((row: any) => String(row.id))).toEqual(ids.slice(1));
  });

  test("bulk delete the records the ids name", async () => {
    const { fake, handlers } = panel();

    expect(await handlers(model).deleteMany(ids)).toEqual({ success: true, deleted: ids.length });
    expect(fake.tables()[table]).toEqual([]);
  });
});

describe("tRPC Prisma handlers with an id that can't be the key's integer", () => {
  test("answer BAD_REQUEST, as the REST routes answer 400", async () => {
    const h = panel().handlers("Gadget");

    for (const call of [() => h.get("abc"), () => h.update("1.5", { name: "x" }), () => h.delete(""), () => h.deleteMany(["1", "two"])]) {
      await expect(call()).rejects.toMatchObject({ code: "BAD_REQUEST", message: "Invalid id" });
    }
  });
});
