import fs from "fs";
import path from "path";

import { CONFLICT_DIR, ensureConflictFolderExcluded, withIntendedPath } from "../src/update/conflicts";
import writeTsconfigJson from "../templates/config/tsconfig.json";
import { cleanupProjects, exists, generatedProject, read, snapshot, writeJson, writeSchema } from "./helpers/generated-project";
import { runCommand } from "./helpers/run-command";

// See tests/migration.test.ts for why child_process is mocked this way. The database check always
// answers "already matches", so the only questions are about conflicts.
// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  execSync: jest.fn(),
  spawnSync: (...args: unknown[]) => (mockSpawnSync ? mockSpawnSync(...args) : { status: 0, stdout: "", stderr: "" }),
}));
mockSpawnSync = jest.fn(() => ({ status: 0, stdout: "", stderr: "" }));

afterAll(cleanupProjects);

const SHOP = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model products {
  id    String @id @default(uuid())
  name  String
}

model orders {
  id    String @id @default(uuid())
  total Int
}
`;

// `code` becomes orders' label field, which changes the code generated for its routes.
const CHANGED = SHOP.replace("total Int", "total Int\n  code  String");
const QUESTION = `Protected route "orders" conflicts with the new schema.\nGenerate an updated copy in "acaraje-update-conflict"?`;

function project(options: { api?: "rest" | "trpc"; protectedRoutes?: string[]; next?: string } = {}) {
  const dir = generatedProject({ orm: "prisma", schema: SHOP, api: options.api, protectedRoutes: options.protectedRoutes ?? ["orders"] });
  writeSchema(dir, "prisma", options.next ?? CHANGED);
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  writeJson(dir, "tsconfig.json", { compilerOptions: { strict: true }, exclude: ["node_modules"] });
  return dir;
}

describe("acaraje update-schema with a conflicting protected route", () => {
  test("writes an updated copy of each protected file, marked with its intended path, when accepted", async () => {
    const dir = project();
    const originals = snapshot(dir);

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([]);
    expect(run.questions).toEqual([QUESTION]);
    for (const [copy, intended] of [
      ["route.ts", "app/api/crud/orders/route.ts"],
      ["[id]/route.ts", "app/api/crud/orders/[id]/route.ts"],
      ["options/route.ts", "app/api/crud/orders/options/route.ts"],
    ]) {
      const content = read(dir, CONFLICT_DIR, "orders", copy);
      expect(content.split("\n")[0]).toBe(`// Intended path: ${intended}`);
      // The original stays exactly as it was.
      expect(read(dir, intended)).toBe(originals[intended]);
    }
    expect(fs.readdirSync(path.join(dir, CONFLICT_DIR))).toEqual(["orders"]);
  });

  test("keeps the copies out of the panel's build", async () => {
    const dir = project();

    await runCommand("update-schema", dir, { confirms: [true] });

    expect(JSON.parse(read(dir, "tsconfig.json")).exclude).toEqual(["node_modules", CONFLICT_DIR]);
    expect(JSON.parse(writeTsconfigJson().toString()).exclude).toContain(CONFLICT_DIR);
  });

  test("declining writes no copy, and the update itself still goes ahead", async () => {
    const dir = project();

    const run = await runCommand("update-schema", dir, { confirms: [false] });

    expect(run.exitCodes).toEqual([]);
    expect(exists(dir, CONFLICT_DIR)).toBe(false);
    expect(read(dir, "lib", "parsed-schema.ts")).toContain('"code"');
  });

  test("asks before overwriting a conflict folder from an earlier run", async () => {
    const dir = project();
    fs.mkdirSync(path.join(dir, CONFLICT_DIR, "orders"), { recursive: true });
    fs.writeFileSync(path.join(dir, CONFLICT_DIR, "orders", "stale.ts"), "// from an earlier run\n");

    const run = await runCommand("update-schema", dir, { confirms: [true, true] });

    expect(run.questions).toEqual([QUESTION, `The following conflict folders will be overwritten:\n- ${CONFLICT_DIR}/orders\nContinue?`]);
    expect(exists(dir, CONFLICT_DIR, "orders", "stale.ts")).toBe(false);
    expect(exists(dir, CONFLICT_DIR, "orders", "route.ts")).toBe(true);
  });

  test("declining the overwrite keeps the earlier folder exactly as it was", async () => {
    const dir = project();
    fs.mkdirSync(path.join(dir, CONFLICT_DIR, "orders"), { recursive: true });
    fs.writeFileSync(path.join(dir, CONFLICT_DIR, "orders", "stale.ts"), "// from an earlier run\n");

    const run = await runCommand("update-schema", dir, { confirms: [true, false] });

    expect(run.exitCodes).toEqual([]);
    expect(fs.readdirSync(path.join(dir, CONFLICT_DIR, "orders"))).toEqual(["stale.ts"]);
  });

  test("copies only the protected sub-route of a partly protected model", async () => {
    const dir = project({ protectedRoutes: ["orders/options"] });

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.questions).toEqual([QUESTION.replace('"orders"', '"orders/options"')]);
    expect(fs.readdirSync(path.join(dir, CONFLICT_DIR, "orders"))).toEqual(["options"]);
  });

  test("offers nothing when the regenerated route would be identical to the protected one", async () => {
    // A field that isn't a label candidate doesn't change the generated route code.
    const dir = project({ next: SHOP.replace("total Int", "total Int\n  note  String?") });

    const run = await runCommand("update-schema", dir);

    expect(run.exitCodes).toEqual([]);
    expect(run.questions).toEqual([]);
    expect(exists(dir, CONFLICT_DIR)).toBe(false);
  });

  test("tRPC: copies the model's protected handler file", async () => {
    const dir = project({ api: "trpc" });

    await runCommand("update-schema", dir, { confirms: [true] });

    expect(read(dir, CONFLICT_DIR, "orders", "orders.ts").split("\n")[0]).toBe("// Intended path: server/trpc/routers/crud/models/orders.ts");
  });

  test("a removed protected model has no updated version, so nothing is offered", async () => {
    const dir = project({ next: SHOP.replace(/model orders \{[\s\S]*?\}\n/, "") });

    const run = await runCommand("update-schema", dir);

    expect(run.questions).toEqual([]);
    expect(exists(dir, "app", "api", "crud", "orders", "route.ts")).toBe(true);
    expect(exists(dir, CONFLICT_DIR)).toBe(false);
  });

  test("a protected route that didn't change is not a conflict", async () => {
    const dir = project({ next: SHOP.replace("name  String", "name  String\n  sku   String?") });

    const run = await runCommand("update-schema", dir);

    expect(run.questions).toEqual([]);
    expect(exists(dir, CONFLICT_DIR)).toBe(false);
  });
});

describe("conflict helpers", () => {
  test("mark each copy with its intended path in a comment its file type allows", () => {
    expect(withIntendedPath("src/app/products/page.tsx", "export {};\n")).toBe("// Intended path: src/app/products/page.tsx\nexport {};\n");
    expect(withIntendedPath("app/globals.css", "")).toBe("/* Intended path: app/globals.css */\n");
    expect(withIntendedPath("notes.yml", "")).toBe("# Intended path: notes.yml\n");
  });

  test("add the conflict folder to tsconfig.json's exclude only once, and leave unreadable files alone", () => {
    const dir = generatedProject({ orm: "prisma" });
    expect(ensureConflictFolderExcluded(dir)).toBe("no-tsconfig");

    writeJson(dir, "tsconfig.json", { include: ["**/*.ts"] });
    expect(ensureConflictFolderExcluded(dir)).toBe("added");
    expect(ensureConflictFolderExcluded(dir)).toBe("present");
    expect(JSON.parse(read(dir, "tsconfig.json"))).toEqual({ include: ["**/*.ts"], exclude: [CONFLICT_DIR] });

    fs.writeFileSync(path.join(dir, "tsconfig.json"), "{ // a comment\n}\n");
    expect(ensureConflictFolderExcluded(dir)).toBe("unreadable");
    expect(read(dir, "tsconfig.json")).toBe("{ // a comment\n}\n");
  });
});
