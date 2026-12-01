import fs from "fs";
import path from "path";

import { loadUpdateConfig } from "../../src/update/config";
import { checkDatabaseStatus } from "../../src/update/migration";
import { cleanupProjects, generatedProject, prismaCliPath, sampleSchema, writeJson, writeSchema } from "../helpers/generated-project";

// Regression (PR #14 audit, finding 1): the Prisma status check put the schema path from
// acaraje-design.json into a shell command line, so a folder name with spaces was split and shell
// syntax in it was interpreted — before any approval. The path must reach Prisma as one argument,
// with no shell involved.
jest.mock("child_process", () => ({ execSync: jest.fn(), spawnSync: jest.fn(() => ({ status: 0, stdout: "", stderr: "" })) }));
const { spawnSync } = jest.requireMock("child_process") as { spawnSync: jest.Mock };

afterAll(cleanupProjects);

test("a schema folder with spaces and shell syntax reaches Prisma as a single argument, without a shell", () => {
  const dir = generatedProject({ orm: "prisma" });
  const folder = "my schemas $(touch pwned)";
  fs.mkdirSync(path.join(dir, folder));
  writeSchema(dir, "prisma", sampleSchema("prisma"));
  fs.renameSync(path.join(dir, "prisma", "schema.prisma"), path.join(dir, folder, "schema.prisma"));
  writeJson(dir, "acaraje-design.json", { DATABASE: { config: { orm: "prisma", schemaPath: `/${folder}` } } });
  const config = loadUpdateConfig(dir);
  if (!config.ok) throw new Error(config.message);
  spawnSync.mockClear();

  expect(checkDatabaseStatus(config.config, dir)).toEqual({ state: "in-sync" });

  const calls = spawnSync.mock.calls.filter(([, , options]) => options?.cwd === dir);
  expect(calls).toHaveLength(1);
  const [file, args, options] = calls[0];
  expect(file).toBe(process.execPath);
  expect(options.shell).toBe(false);
  const schemaArg = `${folder}/schema.prisma`;
  expect(args).toEqual([prismaCliPath(dir), "migrate", "diff", "--from-schema-datasource", schemaArg, "--to-schema-datamodel", schemaArg, "--exit-code"]);
});
