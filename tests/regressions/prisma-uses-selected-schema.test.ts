import fs from "fs";
import path from "path";

import { cleanupProjects, generatedProject, read, sampleSchema, snapshot, writeJson } from "../helpers/generated-project";
import { runCommand } from "../helpers/run-command";

// Regression (PR #14 audit, finding 6): with the schema in a custom folder, update-schema checked
// the database against that schema, but `prisma generate` got no schema path (so Prisma used its
// default location), and a migration whose result couldn't be confirmed was accepted. Every
// built-in Prisma command must use the selected schema, and any migration must be verified
// against it before the panel moves forward.
//
// child_process is mocked as in tests/migration.test.ts; each project command answers the next
// scripted exit code.
// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  execSync: jest.fn(),
  spawnSync: (...args: unknown[]) => (mockSpawnSync ? mockSpawnSync(...args) : { status: 0, stdout: "", stderr: "" }),
}));
const exitCodes: number[] = [];
const projectCalls: { args: string[]; inherit: boolean }[] = [];
mockSpawnSync = jest.fn((_file: string, args: string[], options?: { cwd?: string; stdio?: string }) => {
  if (!options?.cwd) return { status: 0, stdout: "", stderr: "" };
  projectCalls.push({ args, inherit: options.stdio === "inherit" });
  return { status: exitCodes.shift() ?? 0, stdout: "", stderr: "" };
});

afterAll(cleanupProjects);
beforeEach(() => {
  exitCodes.length = 0;
  projectCalls.length = 0;
});

// A panel whose design points at db/schema.prisma, next to an unrelated default prisma/schema.prisma,
// with a custom migration script that update-schema runs as it is (it can't know which schema the
// script migrates, so it must verify the selected one afterwards).
function customSchemaProject() {
  const dir = generatedProject({ orm: "prisma" });
  fs.mkdirSync(path.join(dir, "db"));
  const next = sampleSchema("prisma").replace(/(model User \{[^}]*?)(\n\})/, "$1\n  nickname  String?$2");
  fs.writeFileSync(path.join(dir, "db", "schema.prisma"), next);
  writeJson(dir, "acaraje-design.json", { DATABASE: { config: { orm: "prisma", schemaPath: "/db" } } });
  writeJson(dir, "package.json", { scripts: { "db:migrate": "node scripts/migrate.js" } });
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  return dir;
}

const prismaArgs = (call: { args: string[] }) => call.args.slice(1);

test("Prisma client generation uses the selected schema", async () => {
  const dir = customSchemaProject();
  // Database already matches the selected schema; generation succeeds.
  exitCodes.push(0, 0);

  const run = await runCommand("update-schema", dir);

  expect(run.exitCodes).toEqual([]);
  expect(projectCalls.map(prismaArgs)).toEqual([
    ["migrate", "diff", "--from-schema-datasource", "db/schema.prisma", "--to-schema-datamodel", "db/schema.prisma", "--exit-code"],
    ["generate", "--schema", "db/schema.prisma"],
  ]);
  expect(read(dir, "lib", "parsed-schema.ts")).toContain("nickname");
});

test("a custom migration that can't be confirmed against the selected schema stops the update", async () => {
  const dir = customSchemaProject();
  const before = snapshot(dir);
  // Behind → `npm run db:migrate` succeeds → the re-check can't tell.
  exitCodes.push(2, 0, 1);

  const run = await runCommand("update-schema", dir, { confirms: [true] });

  expect(run.exitCodes).toEqual([1]);
  expect(run.output.join("\n")).toContain("could not confirm that the database matches db/schema.prisma");
  expect(snapshot(dir)).toEqual(before);
});

test("a custom migration that left the selected schema unapplied stops the update", async () => {
  const dir = customSchemaProject();
  const before = snapshot(dir);
  // Behind → the script migrates Prisma's default schema instead → still behind.
  exitCodes.push(2, 0, 2);

  const run = await runCommand("update-schema", dir, { confirms: [true] });

  expect(run.exitCodes).toEqual([1]);
  expect(run.output.join("\n")).toContain("still does not match db/schema.prisma");
  expect(snapshot(dir)).toEqual(before);
});
