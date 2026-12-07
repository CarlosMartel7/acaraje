/**
 * Regression (PR #21 audit, finding 2): Prisma duplication looked the source up with the id
 * string from the URL or tRPC input. Prisma is type-strict, so for an Int or BigInt key
 * `findUnique({ where: { id: "1" } })` finds nothing and duplicating record 1 answered 404. A
 * BigInt key coming back from an insert also can't be sent as JSON.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { fakePrisma } from "../helpers/fake-prisma";
import { loadGeneratedModule, nextServerStub, trpcInitStub, TRPCErrorStub } from "../helpers/generated-module";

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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-prisma-key-types-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
fs.writeFileSync(path.join(dir, "schema.prisma"), SCHEMA);
const schema = prismaParser(path.join(dir, "schema.prisma"));
const restDir = path.join(dir, "rest");
const trpcDir = path.join(dir, "trpc");
generateCRUD(schema, "prisma", "rest", restDir);
generateCRUD(schema, "prisma", "trpc", trpcDir);
const { recordVersion } = loadGeneratedModule(restDir, "lib/crud/duplication.ts");

// Beyond Number.MAX_SAFE_INTEGER, so a lossy conversion would find or report the wrong record.
const BIG = 9007199254740993n;

function panel() {
  const prisma = fakePrisma(["gadget", "ticket", "note"], {}, { gadget: "int", ticket: "bigint" });
  prisma.tables().gadget.push({ id: 1, name: "Lamp" });
  prisma.tables().ticket.push({ id: BIG, title: "Broken lamp" });
  prisma.tables().note.push({ id: "n-1", body: "Call back" });
  const stubs = { "next/server": nextServerStub, "@/lib/prisma": { prisma }, "@/lib/parsed-schema": { parsedSchema: schema } };
  return {
    prisma,
    rest: (model: string, id: string, body: unknown) =>
      loadGeneratedModule(restDir, `app/api/crud/${model}/[id]/route.ts`, stubs).POST(
        { json: async () => body },
        { params: Promise.resolve({ id }) },
      ),
    trpc: (model: string, id: string, body: unknown) =>
      loadGeneratedModule(trpcDir, `server/trpc/routers/crud/models/${model}.ts`, {
        ...stubs,
        "@/server/trpc/init": trpcInitStub,
        "@trpc/server": { TRPCError: TRPCErrorStub },
      }).handlers.duplicate(id, body),
  };
}

// What the browser holds: the row as JSON delivered it (a BigInt arrives as its digits).
const asJson = (row: Record<string, unknown>) => JSON.parse(JSON.stringify(row, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

describe.each(["rest", "trpc"] as const)("Prisma duplication by key type (%s)", (api) => {
  async function duplicate(model: string, id: string) {
    const p = panel();
    const source = p.prisma.tables()[model.toLowerCase()][0];
    const body = { copies: 2, sourceVersion: recordVersion(asJson(source)) };
    const out = api === "rest" ? await p.rest(model, id, body) : { status: 201, body: await p.trpc(model, id, body) };
    return { ...out, prisma: p.prisma };
  }

  test("an Int key", async () => {
    const res = await duplicate("Gadget", "1");

    expect(res.status).toBe(201);
    expect(res.body.ids).toEqual([2, 3]);
    expect(res.prisma.tables().gadget.map((g: any) => g.name)).toEqual(["Lamp", "Lamp", "Lamp"]);
  });

  test("a BigInt key, beyond the safe integer range, reported without losing precision", async () => {
    const res = await duplicate("Ticket", BIG.toString());

    expect(res.status).toBe(201);
    expect(res.body.ids).toEqual(["9007199254740994", "9007199254740995"]);
    expect(() => JSON.stringify(res.body)).not.toThrow();
    expect(res.prisma.tables().ticket).toHaveLength(3);
  });

  test("a text key", async () => {
    const res = await duplicate("Note", "n-1");

    expect(res.status).toBe(201);
    expect(res.prisma.tables().note).toHaveLength(3);
  });

  test("a key that can't be an integer finds no record", async () => {
    const p = panel();
    const body = { copies: 1, sourceVersion: "x" };
    if (api === "rest") {
      expect((await p.rest("Gadget", "abc", body)).status).toBe(404);
    } else {
      await expect(p.trpc("Gadget", "abc", body)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  });
});
