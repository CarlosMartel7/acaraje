/**
 * Data Import's column mapping (lib/import/mapping.ts): suggestions for unambiguous name or label
 * matches (including foreign-key lookups), columns left unmapped with a reason (the generated
 * primary key, ambiguous matches), and the checks applied to the mappings the dialog sends back.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { loadGeneratedModule } from "./helpers/generated-module";

const schema = prismaParser(path.join(__dirname, "sampleDBs", "schema.prisma"));
const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-mapping-"));
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));
generateCRUD(schema, "prisma", "rest", appDir);

const stubs = { "@/lib/parsed-schema": { parsedSchema: schema } };
const mapping = loadGeneratedModule(appDir, "lib/import/mapping.ts", stubs);
const { importSchema } = loadGeneratedModule(appDir, "lib/import/import-schema.ts", stubs);
const user = importSchema.models.User;
const product = importSchema.models.Product;

describe("suggestMappings", () => {
  test("maps columns matching a writable column's name or label, whatever the case or punctuation", () => {
    expect(mapping.suggestMappings(["EMAIL", "Name", "role"], user)).toEqual([
      { column: "EMAIL", target: { field: "email" } },
      { column: "Name", target: { field: "name" } },
      { column: "role", target: { field: "role" } },
    ]);
    expect(mapping.suggestMappings(["seller_id", "Category id"], product)).toEqual([
      { column: "seller_id", target: { field: "sellerId" } },
      { column: "Category id", target: { field: "categoryId" } },
    ]);
  });

  test("maps a foreign key's lookup column, like a seller's email, to the key resolved through it", () => {
    expect(mapping.suggestMappings(["seller email", "category.name"], product)).toEqual([
      { column: "seller email", target: { field: "sellerId", via: "email" } },
      { column: "category.name", target: { field: "categoryId", via: "name" } },
    ]);
  });

  test("never maps the primary key or a timestamp the database keeps, and says why", () => {
    expect(mapping.suggestMappings(["id", "createdAt", "email"], user)).toEqual([
      { column: "id", target: null, note: "Primary key: generated when the record is created" },
      { column: "createdAt", target: null, note: "Set automatically when the record is saved" },
      { column: "email", target: { field: "email" } },
    ]);
  });

  test("leaves columns that match nothing unmapped, without a note", () => {
    expect(mapping.suggestMappings(["nickname"], user)).toEqual([{ column: "nickname", target: null }]);
  });

  test("leaves two columns for the same destination unmapped", () => {
    expect(mapping.suggestMappings(["email", "E-mail", "name"], user)).toEqual([
      { column: "email", target: null, note: "Several columns match Email: email, E-mail" },
      { column: "E-mail", target: null, note: "Several columns match Email: email, E-mail" },
      { column: "name", target: { field: "name" } },
    ]);
  });

  test("leaves a column matching two destinations unmapped", () => {
    // "Created at" labels one column and is the name of another here.
    const config = {
      ...user,
      fields: [
        { name: "createdAt", label: "Created at", kind: "datetime", nullable: false, hasDefault: false, required: true },
        { name: "created_at", label: "Created at", kind: "string", nullable: true, hasDefault: false, required: false },
      ],
      skipped: [],
    };
    expect(mapping.suggestMappings(["created at"], config)).toEqual([
      { column: "created at", target: null, note: "Matches more than one column: Created at, Created at" },
    ]);
  });
});

describe("checkMappings", () => {
  const columns = ["Email", "Full name", "seller", "notes"];

  test("returns a mapping for every file column, ignoring columns it doesn't list", () => {
    const result = mapping.checkMappings(
      [
        { column: "Email", target: { field: "email" } },
        { column: "Full name", target: { field: "name" } },
        { column: "notes", target: null },
      ],
      columns,
      user,
    );
    expect(result).toEqual({
      ok: true,
      mappings: [
        { column: "Email", target: { field: "email" } },
        { column: "Full name", target: { field: "name" } },
        { column: "seller", target: null },
        { column: "notes", target: null },
      ],
    });
  });

  test("accepts a lookup the foreign key offers", () => {
    const result = mapping.checkMappings([{ column: "seller", target: { field: "sellerId", via: "email" } }], columns, product);
    expect(result.ok).toBe(true);
    expect(result.mappings[2]).toEqual({ column: "seller", target: { field: "sellerId", via: "email" } });
  });

  test.each([
    ["not a list", { column: "Email" }, /must be a list/],
    ["an entry without a column", [{ target: null }], /needs the name of a file column/],
    ["an unknown column", [{ column: "Phone", target: null }], /The file has no column "Phone"/],
    ["a column twice", [{ column: "Email", target: null }, { column: "Email", target: null }], /mapped more than once/],
    ["a malformed target", [{ column: "Email", target: "email" }], /mapping of "Email" is not valid/],
    ["the primary key", [{ column: "Email", target: { field: "id" } }], /can't be imported into id: Primary key: generated/],
    ["a managed timestamp", [{ column: "Email", target: { field: "createdAt" } }], /Set automatically/],
    ["an unknown column of the model", [{ column: "Email", target: { field: "nickname" } }], /isn't a column the import can write/],
    ["a lookup on a column that isn't a foreign key", [{ column: "Email", target: { field: "email", via: "name" } }], /email can't be looked up by name/],
    [
      "two columns for one destination",
      [
        { column: "Email", target: { field: "email" } },
        { column: "notes", target: { field: "email" } },
      ],
      /"Email" and "notes" are both mapped to Email/,
    ],
  ])("refuses %s", (_label, input, message) => {
    const result = mapping.checkMappings(input, columns, user);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(message);
  });

  test("refuses a lookup the foreign key doesn't offer", () => {
    const result = mapping.checkMappings([{ column: "seller", target: { field: "sellerId", via: "name" } }], columns, product);
    expect(result).toEqual({ ok: false, error: "sellerId can't be looked up by name." });
  });
});
