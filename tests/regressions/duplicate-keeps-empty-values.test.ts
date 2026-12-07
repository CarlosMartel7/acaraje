/**
 * Regression (PR #21 audit, finding 3): a copy silently replaced an empty field with the column's
 * default. The duplication prefill and the Edit before values dropped explicit NULL and empty
 * strings along with missing values, so the insert left those columns out and the database filled
 * them in again: a caption stored as NULL came back as "default label" in the copy.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub, trpcInitStub, TRPCErrorStub } from "../helpers/generated-module";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

const SCHEMA = `
CREATE TABLE "Label" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "title" TEXT NOT NULL,
  "caption" TEXT DEFAULT 'default label',
  "note" TEXT DEFAULT 'default note',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-empty-values-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
fs.writeFileSync(path.join(dir, "schema.sql"), SCHEMA);
const schema = sqlParser(path.join(dir, "schema.sql"), "Sqlite");
const restDir = path.join(dir, "rest");
const trpcDir = path.join(dir, "trpc");
generateCRUD(schema, "pure-sql", "rest", restDir);
generateCRUD(schema, "pure-sql", "trpc", trpcDir);

const duplication = loadGeneratedModule(restDir, "lib/crud/duplication.ts");
const form = loadGeneratedModule(restDir, "lib/crud/build-form-schema.ts", {
  "@/lib/enum-values": loadGeneratedModule(restDir, "lib/enum-values.ts"),
});
const plan = duplication.planDuplication(schema, "Label");
const fields = schema.models.find((m) => m.name === "Label")!.fields;

let db: any;
let close: () => void;
beforeEach(async () => {
  ({ db, close } = createSqliteKysely(SCHEMA));
  // caption is NULL and note is an empty string on purpose: both are real values to copy.
  await db.insertInto("Label").values({ title: "Fragile", caption: null, note: "", createdAt: "2026-01-01 00:00:00" }).execute();
});
afterEach(() => close());

const rows = () => db.selectFrom("Label").selectAll().orderBy("id").execute();

describe.each(["rest", "trpc"] as const)("duplicating keeps explicit empty values (%s)", (api) => {
  async function duplicate(body: Record<string, unknown>) {
    const stubs = { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } };
    if (api === "rest") {
      return loadGeneratedModule(restDir, "app/api/crud/Label/[id]/route.ts", stubs).POST(
        { json: async () => body },
        { params: Promise.resolve({ id: "1" }) },
      );
    }
    const handlers = loadGeneratedModule(trpcDir, "server/trpc/routers/crud/models/Label.ts", {
      ...stubs,
      "@/server/trpc/init": trpcInitStub,
      "@trpc/server": { TRPCError: TRPCErrorStub },
    }).handlers;
    return { status: 201, body: await handlers.duplicate("1", body) };
  }

  test("direct duplication copies NULL and empty strings as they are", async () => {
    const [source] = await rows();
    const res = await duplicate({ copies: 2, sourceVersion: duplication.recordVersion(source) });

    expect(res.status).toBe(201);
    const copies = (await rows()).slice(1);
    for (const copy of copies) {
      expect(copy).toMatchObject({ title: "Fragile", caption: null, note: "" });
      // Generated values are still left to the database, per copy.
      expect(copy.createdAt).not.toBe("2026-01-01 00:00:00");
    }
  });

  test("Edit before keeps the blanks the user left, instead of the column defaults", async () => {
    const [source] = await rows();
    // The modal shows the prefill, the user only changes the title, and the form submits.
    const shown = { ...duplication.buildDuplicatePrefill(plan, source), title: "Fragile (copy)" };
    const submitted = form.coerceFormValues(fields, Object.fromEntries(Object.entries(shown).map(([k, v]) => [k, v ?? ""])));
    const values = duplication.withExplicitBlanks(plan, submitted, source);

    const res = await duplicate({ copies: 1, sourceVersion: duplication.recordVersion(source), values });

    expect(res.status).toBe(201);
    expect((await rows())[1]).toMatchObject({ title: "Fragile (copy)", caption: null, note: "" });
  });

  test("Edit before stores NULL for a field the user cleared", async () => {
    await db.updateTable("Label").set({ caption: "Handle with care" }).where("id", "=", 1).execute();
    const [source] = await rows();
    const submitted = form.coerceFormValues(fields, { title: "Fragile", caption: "", note: "" });

    const res = await duplicate({
      copies: 1,
      sourceVersion: duplication.recordVersion(source),
      values: duplication.withExplicitBlanks(plan, submitted, source),
    });

    expect(res.status).toBe(201);
    expect((await rows())[1]).toMatchObject({ caption: null, note: "" });
  });
});
