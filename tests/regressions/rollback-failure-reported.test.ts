import fs from "fs";
import path from "path";

import { STAGING_DIR } from "../../src/update/apply";
import { cleanupProjects, exists, generatedProject, read, writeSchema } from "../helpers/generated-project";
import { runCommand } from "../helpers/run-command";

// Regression (PR #14 re-audit, note on finding 5): when Prisma client generation failed and undoing
// the update failed too, the message still said the panel files were restored. It must report what
// actually happened and where the backup is, and keep that backup.
//
// child_process is mocked as in tests/migration.test.ts. The database already matches; `prisma
// generate` fails, and while "running" it makes the new model's route folder read-only, so the
// undo can't delete the file it created there.
// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  execSync: jest.fn(),
  spawnSync: (...args: unknown[]) => (mockSpawnSync ? mockSpawnSync(...args) : { status: 0, stdout: "", stderr: "" }),
}));
let lockedFolder = "";
mockSpawnSync = jest.fn((_file: string, args: string[], options?: { cwd?: string }) => {
  if (options?.cwd && args?.[1] === "generate") {
    fs.chmodSync(lockedFolder, 0o555);
    return { status: 1, stdout: "", stderr: "" };
  }
  return { status: 0, stdout: "", stderr: "" };
});

afterAll(() => {
  if (lockedFolder && fs.existsSync(lockedFolder)) fs.chmodSync(lockedFolder, 0o755);
  cleanupProjects();
});

test("a failed undo is reported as such, with the backup kept for recovery", async () => {
  const dir = generatedProject({ orm: "prisma" });
  writeSchema(dir, "prisma", read(dir, "prisma", "schema.prisma").concat("\nmodel Shipment {\n  id     String @id @default(uuid())\n  weight Float\n}\n"));
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  lockedFolder = path.join(dir, "app", "api", "crud", "Shipment");

  const run = await runCommand("update-schema", dir);

  expect(run.exitCodes).toEqual([1]);
  const message = run.output.join("\n");
  expect(message).toContain("Generating the Prisma client failed");
  expect(message).not.toContain("were restored");
  expect(message).toMatch(/could not be fully restored: undoing it also failed \(.*EACCES.*\); the replaced and removed files are backed up in \.acaraje-update-staging/);
  // The backup the message points to is still there.
  const backups = fs.readdirSync(path.join(dir, STAGING_DIR)).filter((name) => name.endsWith("-backup"));
  expect(backups).toHaveLength(1);
  expect(exists(dir, STAGING_DIR, backups[0], "lib", "parsed-schema.ts")).toBe(true);
});
