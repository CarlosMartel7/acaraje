import fs from "fs";
import path from "path";

import { AUTH_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-auth";
import { SCHEMA, cleanupBetterAuthProjects, initProject } from "../helpers/better-auth-project";
import { read, snapshot } from "../helpers/generated-project";
import { runCommand } from "../helpers/run-command";

// Regression (PR #17 audit, finding 3): renaming a column Better Auth uses, alongside an unrelated
// change, let update-schema run the migration and regenerate the panel while lib/auth/better-auth.ts
// kept the old name, so sign-in broke against the migrated database. Until there is a supported
// update path, changes to mapped auth fields must stop the update before any migration.

// The auth script reports success; every other command (prisma generate, the migration) succeeds.
jest.mock("child_process", () => ({
  execSync: jest.fn(),
  spawnSync: jest.fn((_file: string, args: string[] = []) => ({
    status: 0,
    stdout: args.includes("check") || args.includes("create-admin") ? `${AUTH_SCRIPT_RESULT_MARKER}{"ok":true}\n` : "",
    stderr: "",
  })),
}));

afterAll(cleanupBetterAuthProjects);

// Whether a migration (db push, migrate, or a package.json script) was started.
function migrationsRun(): string[] {
  const { spawnSync } = require("child_process") as { spawnSync: jest.Mock };
  return spawnSync.mock.calls
    .map(([file, args]) => [file, ...(args ?? [])].join(" "))
    .filter((command) => /\bdb push\b|\bmigrate\b|npm run/.test(command));
}

const RENAMED_EMAIL = SCHEMA.replace("  mail          String         @unique", "  emailAddress  String         @unique");
const WITH_PRICE = (schema: string) => schema.replace("  name    String\n  ownerId", "  name    String\n  price   Int?\n  ownerId");

test("renaming a mapped auth column stops update-schema before any migration, and changes nothing", async () => {
  const dir = await initProject("rest");
  fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), WITH_PRICE(RENAMED_EMAIL));
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  const before = snapshot(dir);
  const { spawnSync } = require("child_process") as { spawnSync: jest.Mock };
  spawnSync.mockClear();

  const run = await runCommand("update-schema", dir, { confirms: [true, true, true] });

  expect(run.exitCodes).toEqual([1]);
  const output = run.output.join("\n");
  expect(output).toContain('AUTH.config.models.user.fields.email: model "Member" has no field "mail"');
  expect(output).toContain("Nothing was changed");
  expect(run.questions).toEqual([]);
  expect(migrationsRun()).toEqual([]);
  expect(snapshot(dir)).toEqual(before);
});

test("the dry run reports the same problem instead of an impact", async () => {
  const dir = await initProject("trpc");
  fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), WITH_PRICE(RENAMED_EMAIL));

  const run = await runCommand("update-schema", dir, { args: [{ dryRun: true }] });

  expect(run.exitCodes).toEqual([1]);
  expect(run.output.join("\n")).toContain('model "Member" has no field "mail"');
  expect(fs.existsSync(path.join(dir, "dry-run.txt"))).toBe(false);
});

test("an unrelated schema change still updates the panel", async () => {
  const dir = await initProject("rest");
  fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), WITH_PRICE(SCHEMA));
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");

  const run = await runCommand("update-schema", dir, { confirms: [true] });

  expect(run.exitCodes).toEqual([]);
  expect(read(dir, "lib", "parsed-schema.ts")).toContain('"price"');
});

// Follow-up (PR #17 audit, finding 3 re-check): renaming the email column *and* updating
// AUTH.config to match passed the schema check, so update-schema succeeded while the generated
// sign-in still used the old column. Any change to the Better Auth settings the sign-in was
// generated from must stop the update until there is a supported way to regenerate it.
function editDesign(dir: string, edit: (auth: any) => void): void {
  const file = path.join(dir, "acaraje-design.json");
  const design = JSON.parse(fs.readFileSync(file, "utf-8"));
  edit(design.AUTH.config);
  fs.writeFileSync(file, JSON.stringify(design, null, 2));
}

test("renaming a mapped column and the design together still stops the update, and changes nothing", async () => {
  const dir = await initProject("rest");
  fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), WITH_PRICE(RENAMED_EMAIL));
  editDesign(dir, (auth) => {
    auth.models.user.fields.email = "emailAddress";
  });
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  const before = snapshot(dir);
  const { spawnSync } = require("child_process") as { spawnSync: jest.Mock };
  spawnSync.mockClear();

  const run = await runCommand("update-schema", dir, { confirms: [true, true, true] });

  expect(run.exitCodes).toEqual([1]);
  const output = run.output.join("\n");
  expect(output).toContain("generated for different Better Auth settings");
  expect(output).toContain("Nothing was changed");
  expect(run.questions).toEqual([]);
  expect(migrationsRun()).toEqual([]);
  expect(snapshot(dir)).toEqual(before);
  expect(read(dir, "lib", "auth", "better-auth.ts")).toContain('email: "mail"');
});

test("changing other Better Auth settings the sign-in was generated from also stops the update", async () => {
  const dir = await initProject("rest");
  editDesign(dir, (auth) => {
    auth.access.allowedValues = ["ADMIN", "EDITOR"];
  });

  const run = await runCommand("update-schema", dir, { args: [{ dryRun: true }] });

  expect(run.exitCodes).toEqual([1]);
  expect(run.output.join("\n")).toContain("generated for different Better Auth settings");
});

test("a sign-in without the recorded settings stops the update instead of guessing", async () => {
  const dir = await initProject("rest");
  const file = path.join(dir, "lib", "auth", "better-auth.ts");
  fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/^\/\/ acaraje-auth-config:.*\n/m, ""));

  const run = await runCommand("update-schema", dir, { args: [{ dryRun: true }] });

  expect(run.exitCodes).toEqual([1]);
  expect(run.output.join("\n")).toContain("lib/auth/better-auth.ts doesn't record the Better Auth settings");
});
