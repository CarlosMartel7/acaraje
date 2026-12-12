import { cleanupProjects, generatedProject } from "../helpers/generated-project";
import { loadGeneratedModule } from "../helpers/generated-module";

// Regression (PR #17 audit, finding 4): the generated Prisma REST CRUD routes didn't type-check
// against the real Prisma client, so Prisma + REST panels failed `next build`. The [id] routes also
// handed Prisma the URL's id as a string, which an Int or BigInt id column rejects. Ids must
// arrive as the model's id type (400 when they can't), for single records and bulk deletes alike.

afterAll(cleanupProjects);

const SCHEMA = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Product {
  id   Int    @id @default(autoincrement())
  name String
}

model Ledger {
  id     BigInt @id @default(autoincrement())
  amount Int
}

model Tag {
  id   String @id @default(uuid())
  name String
}
`;

class FakeResponse {
  constructor(
    public body: unknown,
    public status: number,
  ) {}
  static json(body: unknown, init?: { status?: number }) {
    return new FakeResponse(body, init?.status ?? 200);
  }
}

// A Prisma delegate that records the arguments of every call and returns them.
function recordingPrisma() {
  const calls: { model: string; method: string; args: any }[] = [];
  const prisma: any = new Proxy(
    {},
    {
      get: (_target, model: string) =>
        // Writes run in an interactive transaction; this database has no AuditLogs table.
        model === "$transaction"
          ? (work: (tx: unknown) => unknown) => work(prisma)
          : model === "$queryRawUnsafe"
            ? async () => [{ present: 0 }]
            : new Proxy(
          {},
          {
            get: (_t, method: string) => async (args: any) => {
              calls.push({ model, method, args });
              return method === "deleteMany" ? { count: 0 } : { id: "stored" };
            },
          },
        ),
    },
  );
  return { prisma, calls };
}

function routes(_model: string) {
  const dir = generatedProject({ orm: "prisma", api: "rest", schema: SCHEMA });
  const { prisma, calls } = recordingPrisma();
  const stubs = { "next/server": { NextResponse: FakeResponse, NextRequest: class {} }, "@/lib/prisma": { prisma } };
  return { calls, load: (file: string) => loadGeneratedModule(dir, file, stubs) };
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const jsonRequest = (body: unknown) => ({ json: async () => body, headers: new Headers() });

test("an Int id from the URL reaches Prisma as a number, and a non-numeric one is a 400", async () => {
  const { load, calls } = routes("Product");
  const route = load("app/api/crud/Product/[id]/route.ts");

  await route.GET({}, params("5"));
  await route.PUT(jsonRequest({ name: "Lamp" }), params("5"));
  await route.DELETE({ headers: new Headers() }, params("5"));
  expect(calls.map((call) => call.args.where)).toEqual([{ id: 5 }, { id: 5 }, { id: 5 }]);

  for (const bad of ["abc", "1.5", ""]) {
    expect(await route.GET({}, params(bad))).toMatchObject({ status: 400 });
  }
  expect(calls).toHaveLength(3);
});

test("a BigInt id from the URL reaches Prisma as a bigint", async () => {
  const { load, calls } = routes("Ledger");

  await load("app/api/crud/Ledger/[id]/route.ts").GET({}, params("9007199254740993"));

  expect(calls[0].args.where).toEqual({ id: BigInt("9007199254740993") });
});

test("bulk deletes convert every id, and reject the request when one can't be converted", async () => {
  const { load, calls } = routes("Product");
  const route = load("app/api/crud/Product/route.ts");

  await route.DELETE(jsonRequest({ ids: ["1", 2] }));
  expect(calls[0].args.where).toEqual({ id: { in: [1, 2] } });

  expect(await route.DELETE(jsonRequest({ ids: ["1", "x"] }))).toMatchObject({ status: 400 });
  expect(calls).toHaveLength(1);
});

test("a String id is passed through unchanged", async () => {
  const { load, calls } = routes("Tag");

  await load("app/api/crud/Tag/[id]/route.ts").GET({}, params("a1b2"));

  expect(calls[0].args.where).toEqual({ id: "a1b2" });
});
