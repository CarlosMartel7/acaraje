import fs from "fs";
import path from "path";

import { STAGING_DIR } from "../../src/update/apply";
import { cleanupProjects, exists, generatedProject, read, snapshot, writeSchema } from "../helpers/generated-project";
import { runCommand } from "../helpers/run-command";

// Regression (PR #14 audit, finding 5): update-schema discarded its backups before generating the
// Prisma client. When generation failed, the panel and lib/parsed-schema.ts stayed updated, and a
// retry exited early because the saved schema already matched. The update must be undone when
// client generation fails, so a retry redoes it, and an approved migration that already ran is
// reported separately.
//
// child_process is mocked as in tests/migration.test.ts: project commands answer scripted exit
// codes, so the database check answers "behind" then "in sync", and client generation fails on the
// first update only.
// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
// eslint-disable-next-line no-var
var mockExecSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  execSync: (...args: unknown[]) => mockExecSync?.(...args),
  spawnSync: (...args: unknown[]) => (mockSpawnSync ? mockSpawnSync(...args) : { status: 0, stdout: "", stderr: "" }),
}));
const projectExitCodes: number[] = [];
mockSpawnSync = jest.fn((_file: string, _args: unknown, options?: { cwd?: string }) => ({
  status: options?.cwd ? projectExitCodes.shift() ?? 0 : 0,
  stdout: "",
  stderr: "",
}));
mockExecSync = jest.fn();

afterAll(cleanupProjects);

test("a failed Prisma client generation undoes the update, and a retry completes it", async () => {
  const dir = generatedProject({ orm: "prisma" });
  writeSchema(dir, "prisma", read(dir, "prisma", "schema.prisma").replace(/(model User \{[^}]*?)(\n\})/, "$1\n  nickname  String?$2"));
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "reviewed\n");
  const before = snapshot(dir);

  // First run: database behind → approved migration succeeds → database in sync → generation fails.
  projectExitCodes.push(2, 0, 0, 1);
  const failed = await runCommand("update-schema", dir, { confirms: [true] });

  expect(failed.exitCodes).toEqual([1]);
  const message = failed.output.join("\n");
  expect(message).toContain("Generating the Prisma client failed (`prisma generate --schema prisma/schema.prisma` exited with code 1)");
  expect(message).toContain("The panel files were restored");
  expect(message).toContain("The database migration you approved already ran");
  expect(snapshot(dir)).toEqual(before);
  expect(exists(dir, STAGING_DIR)).toBe(false);

  // Retry: the database already matches, so no migration runs; this time generation succeeds.
  projectExitCodes.push(0, 0);
  const retried = await runCommand("update-schema", dir);

  expect(retried.exitCodes).toEqual([]);
  expect(retried.questions).toEqual([]);
  expect(read(dir, "lib", "parsed-schema.ts")).toContain("nickname");
  expect(exists(dir, "old-dry-run.txt")).toBe(true);
  expect(exists(dir, STAGING_DIR)).toBe(false);
});
