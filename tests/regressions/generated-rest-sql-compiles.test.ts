/**
 * Regression (PR #12 audit, issue #8): a freshly generated REST panel using pure SQL must
 * type-check. The list route read `countResult?.count` from a count query whose selection had
 * no declared `count` field, so TypeScript rejected every pure-SQL REST list route and the
 * generated app failed to build.
 *
 * Compiles the generated CRUD routes with the project's own `tsc` against the real Kysely types.
 * Only Next.js, the database client and storage are stubbed, by their real public shapes.
 */
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { generateTriggers } from "../../src/steps/generate-triggers";
import { sqlParser } from "../../src/steps/sql-parser";
import writeGlobalTypes from "../../templates/config/global.d";
import writeParsedSchema from "../../templates/lib/parsed-schema";

const ROOT = path.join(__dirname, "..", "..");
const TSC = path.join(ROOT, "node_modules", ".bin", "tsc");

let dir: string;
afterAll(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test("a generated REST + pure-SQL panel's CRUD routes type-check", () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-rest-sql-compile-"));
  const schema = sqlParser(path.join(ROOT, "tests", "sampleDBs", "schema.postgresql.sql"), "PostgreSql");
  generateCRUD(schema, "pure-sql", "rest", dir);
  // Like init: Bulk Update names the triggers it finds in lib/parsed-triggers.ts (the trigger library's catalog).
  generateTriggers("Acaraje", "postgresql", "pure-sql", dir);
  fs.writeFileSync(path.join(dir, "global.d.ts"), writeGlobalTypes().toString());
  fs.writeFileSync(path.join(dir, "lib", "parsed-schema.ts"), writeParsedSchema(schema).toString());

  fs.mkdirSync(path.join(dir, "stubs"));
  fs.writeFileSync(
    path.join(dir, "stubs", "next-server.d.ts"),
    `export declare class NextRequest extends Request {}
export declare class NextResponse extends Response {
  static json(body: unknown, init?: ResponseInit): NextResponse;
}
`,
  );
  // lib/db.ts exports this type; stubbing it keeps the pg driver out of the check.
  fs.writeFileSync(path.join(dir, "stubs", "db.d.ts"), `export declare const db: import("kysely").Kysely<any>;\n`);
  // lib/audit/actor.ts reads the session, which generateAuth (not run here) writes.
  // lib/crud/field-writes.ts checks file references through lib/storage, which isn't generated here.
  fs.writeFileSync(path.join(dir, "stubs", "lib-storage.d.ts"), `export declare function getObjectStorage(): Storage.ObjectStorage;\n`);
  fs.writeFileSync(path.join(dir, "stubs", "auth-session.d.ts"), `export declare function getSession(): Promise<{ username: string } | null>;\n`);

  fs.writeFileSync(
    path.join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["ES2022", "DOM"],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        // Panels always have Node's types (Next.js ships them); routes read their settings from
        // process.env, like the Data Export and Bulk Update limits.
        types: ["node"],
        typeRoots: [path.join(ROOT, "node_modules", "@types")],
        paths: {
          "@/lib/db": ["./stubs/db.d.ts"],
          "@/lib/auth/session": ["./stubs/auth-session.d.ts"],
          "@/lib/storage": ["./stubs/lib-storage.d.ts"],
          "@/*": ["./*"],
          "next/server": ["./stubs/next-server.d.ts"],
          kysely: [path.join(ROOT, "node_modules", "kysely")],
          zod: [path.join(ROOT, "node_modules", "zod")],
        },
      },
      include: ["global.d.ts", "lib/triggers/types.d.ts", "lib/crud/**/*.ts", "lib/parsed-schema.ts", "app/api/crud/**/*.ts"],
    }),
  );

  let output = "";
  try {
    execFileSync(TSC, ["-p", path.join(dir, "tsconfig.json")], { encoding: "utf-8", stdio: "pipe" });
  } catch (err: any) {
    output = `${err.stdout ?? ""}${err.stderr ?? ""}`;
  }
  expect(output).toBe("");
});
