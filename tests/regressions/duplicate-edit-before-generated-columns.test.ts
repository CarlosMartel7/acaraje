/**
 * Regression (PR #21 audit, finding 4): Edit before accepted values for columns the duplication
 * plan says the create flow must generate. The server kept every plan column of the submitted
 * form, so a copy could carry a hand-written key, creation time or audit trail ("createdBy",
 * "deletedAt") instead of getting fresh values. Unique values and required relationships stay
 * replaceable: that's what Edit before is for.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub, trpcInitStub, TRPCErrorStub } from "../helpers/generated-module";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

const SCHEMA = `
CREATE TABLE "Owner" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL
);

CREATE TABLE "Doc" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "title" TEXT NOT NULL,
  "slug" TEXT UNIQUE,
  "ownerId" INTEGER NOT NULL REFERENCES "Owner"("id"),
  "createdBy" TEXT,
  "deletedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-edit-generated-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
fs.writeFileSync(path.join(dir, "schema.sql"), SCHEMA);
const schema = sqlParser(path.join(dir, "schema.sql"), "Sqlite");
const restDir = path.join(dir, "rest");
const trpcDir = path.join(dir, "trpc");
generateCRUD(schema, "pure-sql", "rest", restDir);
generateCRUD(schema, "pure-sql", "trpc", trpcDir);
const { recordVersion } = loadGeneratedModule(restDir, "lib/crud/duplication.ts");

let db: any;
let close: () => void;
beforeEach(async () => {
  ({ db, close } = createSqliteKysely(SCHEMA));
  await db.insertInto("Owner").values([{ name: "Ana" }, { name: "Bo" }]).execute();
  await db
    .insertInto("Doc")
    .values({ title: "Spec", slug: "spec", ownerId: 1, createdBy: "ana", createdAt: "2026-01-01 00:00:00" })
    .execute();
});
afterEach(() => close());

const rows = () => db.selectFrom("Doc").selectAll().orderBy("id").execute();

describe.each(["rest", "trpc"] as const)("Edit before only writes editable columns (%s)", (api) => {
  async function duplicate(body: Record<string, unknown>) {
    const stubs = { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } };
    if (api === "rest") {
      return loadGeneratedModule(restDir, "app/api/crud/Doc/[id]/route.ts", stubs).POST(
        { json: async () => body },
        { params: Promise.resolve({ id: "1" }) },
      );
    }
    const handlers = loadGeneratedModule(trpcDir, "server/trpc/routers/crud/models/Doc.ts", {
      ...stubs,
      "@/server/trpc/init": trpcInitStub,
      "@trpc/server": { TRPCError: TRPCErrorStub },
    }).handlers;
    return { status: 201, body: await handlers.duplicate("1", body) };
  }

  test("generated keys, timestamps and audit fields are ignored; unique values and relationships apply", async () => {
    const [source] = await rows();
    const values = {
      title: "Spec v2",
      slug: "spec-v2",
      ownerId: 2,
      id: 77,
      createdAt: "1999-01-01 00:00:00",
      createdBy: "mallory",
      deletedAt: "2026-02-01 00:00:00",
    };

    const res = await duplicate({ copies: 1, sourceVersion: recordVersion(source), values });

    expect(res.status).toBe(201);
    const copy = (await rows())[1];
    expect(copy).toMatchObject({ id: 2, title: "Spec v2", slug: "spec-v2", ownerId: 2, createdBy: null, deletedAt: null });
    expect(copy.createdAt).not.toBe("1999-01-01 00:00:00");
  });

  test("an ignored key doesn't count as a value every copy would share", async () => {
    const [source] = await rows();
    const res = await duplicate({ copies: 2, sourceVersion: recordVersion(source), values: { title: "Spec", ownerId: 1, id: 77 } });

    expect(res.status).toBe(201);
    expect((await rows()).map((d: any) => d.id)).toEqual([1, 2, 3]);
  });
});
