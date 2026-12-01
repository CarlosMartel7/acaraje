import fs from "fs";
import os from "os";
import path from "path";

import { readGeneratedSchema } from "../../src/update/generated-state";

// Regression (PR #14 audit, finding 2): lib/parsed-schema.ts was evaluated as JavaScript to read
// the panel's previous schema, so any code in it ran inside the CLI. It must be read as data only:
// executable syntax is rejected, even when the result would look like a valid schema.
const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function panelWith(literal: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-parsed-schema-"));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, "lib"));
  fs.writeFileSync(path.join(dir, "lib", "parsed-schema.ts"), `export const parsedSchema: PrismaSchema.ParsedSchema = ${literal};\n`);
  return dir;
}

test.each([
  ["a method call", `{ "models": [].concat([]), "enums": [], "relations": [], "datasource": null, "generator": null, "rawContent": "" }`],
  ["an immediately invoked function", `{ "models": (() => [])(), "enums": [], "relations": [], "datasource": null, "generator": null, "rawContent": "" }`],
  ["a template literal with an expression", "{ \"models\": [], \"enums\": [], \"relations\": [], \"datasource\": null, \"generator\": null, \"rawContent\": `${1 + 1}` }"],
  ["a getter", `{ get models() { return []; }, "enums": [], "relations": [], "datasource": null, "generator": null, "rawContent": "" }`],
  ["a comment", `{ /* hidden */ "models": [], "enums": [], "relations": [], "datasource": null, "generator": null, "rawContent": "" }`],
])("rejects %s instead of running it", (_label, literal) => {
  expect(readGeneratedSchema(panelWith(literal))).toMatchObject({ ok: false, reason: "unreadable" });
});

test("still reads the generator's own literal format", () => {
  const dir = panelWith(`{
  "models": [{
    "name": "User",
    "fields": [{
      "name": "role",
      "type": "TEXT",
      "isRequired": true,
      "isList": false,
      "isId": false,
      "isUnique": false,
      "hasDefault": true,
      "defaultValue": "'BUYER'",
      "pseudoEnumValues": undefined,
      "isRelation": false,
      "relationFields": [],
      "attributes": [],
      "rawLine": '"role" TEXT NOT NULL DEFAULT \\'BUYER\\', -- caf\\u00e9',
    }],
    "indexes": [],
  }],
  "enums": [],
  "relations": [],
  "datasource": { "provider": "sqlite", "url": "unknown" },
  "generator": null,
  "rawContent": 'CREATE TABLE "User" (\\n);\\n',
}`);

  const result = readGeneratedSchema(dir);

  expect(result.ok).toBe(true);
  expect(result.ok && result.schema.models[0].fields[0].rawLine).toBe(`"role" TEXT NOT NULL DEFAULT 'BUYER', -- café`);
  expect(result.ok && result.schema.rawContent).toBe('CREATE TABLE "User" (\n);\n');
});

test("treats a __proto__ key as plain data", () => {
  const dir = panelWith(`{ "__proto__": { "polluted": true }, "models": [], "enums": [], "relations": [], "datasource": null, "generator": null, "rawContent": "" }`);

  expect(readGeneratedSchema(dir).ok).toBe(true);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});
