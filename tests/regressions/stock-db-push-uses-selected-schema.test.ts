import fs from "fs";
import path from "path";

import { cleanupProjects, generatedProject, read, sampleSchema, writeJson } from "../helpers/generated-project";
import { runCommand } from "../helpers/run-command";
import writePackageJson from "../../templates/config/package.json";

// Regression (PR #14 re-audit, finding 6): every generated panel ships a `db:push` script that runs
// plain `prisma db push`, which reads Prisma's default schema location. Discovery preferred that
// script, so with the schema in a custom folder, approving the migration could change the database
// to match the *default* schema before the post-migration check stopped the update. The stock entry
// must run as a built-in command against the schema selected in acaraje-design.json.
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
const projectCalls: { file: string; args: string[]; inherit: boolean }[] = [];
mockSpawnSync = jest.fn((file: string, args: string[], options?: { cwd?: string; stdio?: string }) => {
  if (!options?.cwd) return { status: 0, stdout: "", stderr: "" };
  projectCalls.push({ file, args, inherit: options.stdio === "inherit" });
  return { status: exitCodes.shift() ?? 0, stdout: "", stderr: "" };
});

afterAll(cleanupProjects);

test("the stock db:push script runs as `prisma db push --schema <selected>`, never through npm", async () => {
  const dir = generatedProject({ orm: "prisma" });
  fs.mkdirSync(path.join(dir, "db"));
  fs.writeFileSync(path.join(dir, "db", "schema.prisma"), sampleSchema("prisma").replace(/(model User \{[^}]*?)(\n\})/, "$1\n  nickname  String?$2"));
  writeJson(dir, "acaraje-design.json", { DATABASE: { config: { orm: "prisma", schemaPath: "/db" } } });
  // The package.json `acaraje init` writes, stock `db:push` script included.
  fs.writeFileSync(path.join(dir, "package.json"), writePackageJson("postgresql", "rest").toString());
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  // Behind → migration succeeds → in sync → client generated.
  exitCodes.push(2, 0, 0, 0);

  const run = await runCommand("update-schema", dir, { confirms: [true] });

  expect(run.exitCodes).toEqual([]);
  expect(run.questions).toEqual(['A database migration is required.\nRun "prisma db push --schema db/schema.prisma"?']);
  const migration = projectCalls.find((call) => call.inherit && call.args[1] !== "generate")!;
  expect(migration.args.slice(1)).toEqual(["db", "push", "--schema", "db/schema.prisma"]);
  expect(projectCalls.some((call) => call.file === "npm")).toBe(false);
  expect(read(dir, "lib", "parsed-schema.ts")).toContain("nickname");
});
