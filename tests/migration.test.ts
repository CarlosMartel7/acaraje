import fs from "fs";
import path from "path";

import { UpdateConfig, loadUpdateConfig } from "../src/update/config";
import {
  CommandRunner,
  MigrationAssessment,
  checkDatabaseStatus,
  coordinateMigration,
  discoverMigrationCommand,
} from "../src/update/migration";
import { cleanupProjects, generatedProject, read, sampleSchema, snapshot, writeJson, writeSchema } from "./helpers/generated-project";
import { runCommand } from "./helpers/run-command";

// spawnSync runs both the read-only `prisma migrate diff` check and approved migrations, always
// inside the project (a `cwd` option); each test scripts their exit codes. Other callers
// (detect-libc, loaded by ts-poet) get a neutral answer. execSync only runs `prisma generate` after a successful update.
const NEUTRAL = { status: 0, stdout: "", stderr: "" };
// The command reloads its modules (jest.resetModules), which rebuilds this mock; delegating to the
// module-level jest.fn()s keeps every reload pointing at the same, scriptable functions. `var` so a
// call made while imports are still loading (before these lines run) sees undefined, not a TDZ error.
// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
// eslint-disable-next-line no-var
var mockExecSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  execSync: (...args: unknown[]) => mockExecSync?.(...args),
  spawnSync: (...args: unknown[]) => (mockSpawnSync ? mockSpawnSync(...args) : { status: 0, stdout: "", stderr: "" }),
}));
mockSpawnSync = jest.fn(() => NEUTRAL);
mockExecSync = jest.fn();
const spawnSync = mockSpawnSync;
const execSync = mockExecSync;

function scriptShell(...exitCodes: number[]) {
  spawnSync.mockImplementation((_file: string, _args: unknown, options?: { cwd?: string }) =>
    options?.cwd ? { status: exitCodes.length > 1 ? exitCodes.shift() : exitCodes[0] ?? 0, stdout: "", stderr: "" } : NEUTRAL,
  );
}
const shellCalls = () => spawnSync.mock.calls.filter(([, , options]) => options?.cwd);
// What a spawned project command looks like when shown, e.g. "prisma db push --schema ...".
const shown = (call: unknown[]) => `prisma ${(call[1] as string[]).slice(1).join(" ")}`;

afterAll(cleanupProjects);
beforeEach(() => {
  spawnSync.mockClear();
  scriptShell(0);
  execSync.mockReset();
});

function configOf(dir: string): UpdateConfig {
  const result = loadUpdateConfig(dir);
  if (!result.ok) throw new Error(result.message);
  return result.config;
}

// A runner answering each command with the next scripted exit code, recording what ran.
function scriptedRunner(...exitCodes: number[]) {
  const calls: { command: string; inherit: boolean }[] = [];
  const run: CommandRunner = (invocation, { inherit }) => {
    calls.push({ command: invocation.display, inherit });
    return { exitCode: exitCodes.shift() ?? 0, output: "" };
  };
  return { run, calls };
}

function scriptedAsk(...answers: boolean[]) {
  const questions: string[] = [];
  const ask = async (message: string) => {
    questions.push(message);
    return answers.shift() ?? false;
  };
  return { ask, questions };
}

describe("discoverMigrationCommand", () => {
  test("prefers the project's own migration script", () => {
    const dir = generatedProject({ orm: "prisma" });
    writeJson(dir, "package.json", { scripts: { "db:push": "prisma db push", "db:migrate": "prisma migrate deploy" } });

    expect(discoverMigrationCommand(configOf(dir), dir)).toEqual({
      invocation: { file: "npm", args: ["run", "db:migrate"], display: "npm run db:migrate", shell: process.platform === "win32" },
      source: "package.json script",
    });
  });

  test("falls back to Prisma: migrate dev with a migrations folder, db push without one", () => {
    const dir = generatedProject({ orm: "prisma" });

    expect(discoverMigrationCommand(configOf(dir), dir)?.invocation.display).toBe("prisma db push --schema prisma/schema.prisma");
    fs.mkdirSync(path.join(dir, "prisma", "migrations"));
    expect(discoverMigrationCommand(configOf(dir), dir)?.invocation.display).toBe("prisma migrate dev --schema prisma/schema.prisma");
  });

  test("never guesses a raw SQL command, and ignores the Prisma script generated panels ship", () => {
    const dir = generatedProject({ orm: "pure-sql" });
    writeJson(dir, "package.json", { scripts: { "db:push": "prisma db push" } });
    expect(discoverMigrationCommand(configOf(dir), dir)).toBeUndefined();

    writeJson(dir, "package.json", { scripts: { "db:push": "prisma db push", migrate: "node scripts/migrate.js" } });
    expect(discoverMigrationCommand(configOf(dir), dir)?.invocation.display).toBe("npm run migrate");
  });
});

describe("checkDatabaseStatus", () => {
  test("reads `prisma migrate diff --exit-code`: 0 in sync, 2 pending, anything else unknown", () => {
    const dir = generatedProject({ orm: "prisma" });
    const config = configOf(dir);

    expect(checkDatabaseStatus(config, dir, scriptedRunner(0).run)).toEqual({ state: "in-sync" });
    expect(checkDatabaseStatus(config, dir, scriptedRunner(2).run)).toEqual({ state: "pending" });
    expect(checkDatabaseStatus(config, dir, scriptedRunner(1).run)).toMatchObject({ state: "unknown" });

    const { run, calls } = scriptedRunner(0);
    checkDatabaseStatus(config, dir, run);
    expect(calls).toEqual([
      {
        command: "prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code",
        inherit: false,
      },
    ]);
  });

  test("can't check a raw SQL database", () => {
    const dir = generatedProject({ orm: "pure-sql" });
    const { run, calls } = scriptedRunner();

    expect(checkDatabaseStatus(configOf(dir), dir, run)).toMatchObject({ state: "unknown" });
    expect(calls).toEqual([]);
  });
});

describe("coordinateMigration", () => {
  const prismaDir = generatedProject({ orm: "prisma" });
  const sqlDir = generatedProject({ orm: "pure-sql" });
  const pushCommand = {
    invocation: { file: "node", args: ["prisma", "db", "push"], display: "prisma db push --schema prisma/schema.prisma" },
    source: "Prisma db push workflow" as const,
  };
  const pending: MigrationAssessment = { required: true, status: { state: "pending" }, command: pushCommand };

  test("accepts a migration completed beforehand without asking or running anything", async () => {
    const { ask, questions } = scriptedAsk();
    const { run, calls } = scriptedRunner();

    const outcome = await coordinateMigration(configOf(prismaDir), { ...pending, status: { state: "in-sync" } }, ask, prismaDir, run);

    expect(outcome.ok).toBe(true);
    expect(questions).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("runs the detected command only after approval, then confirms the database matches", async () => {
    const { ask, questions } = scriptedAsk(true);
    const { run, calls } = scriptedRunner(0, 0);

    const outcome = await coordinateMigration(configOf(prismaDir), pending, ask, prismaDir, run);

    expect(outcome).toEqual({ ok: true, message: `Ran "${pushCommand.invocation.display}".`, ran: true });
    expect(questions).toEqual([`A database migration is required.\nRun "${pushCommand.invocation.display}"?`]);
    expect(calls.map((call) => call.command)).toEqual([pushCommand.invocation.display, expect.stringContaining("prisma migrate diff")]);
    expect(calls[0].inherit).toBe(true);
  });

  test("stops when the approved migration fails, or leaves the database out of sync", async () => {
    const failed = await coordinateMigration(configOf(prismaDir), pending, scriptedAsk(true).ask, prismaDir, scriptedRunner(1).run);
    expect(failed).toEqual({ ok: false, message: expect.stringContaining("failed (exit code 1)") });

    const drifted = await coordinateMigration(configOf(prismaDir), pending, scriptedAsk(true).ask, prismaDir, scriptedRunner(0, 2).run);
    expect(drifted).toEqual({ ok: false, message: expect.stringContaining("still does not match") });
  });

  test("stops when the developer declines and Prisma shows the migration is outstanding", async () => {
    const { run, calls } = scriptedRunner();

    const outcome = await coordinateMigration(configOf(prismaDir), pending, scriptedAsk(false).ask, prismaDir, run);

    expect(outcome).toEqual({ ok: false, message: expect.stringContaining("does not match the schema yet") });
    expect(calls).toEqual([]);
  });

  test("raw SQL: declining to run the command is fine when the developer already applied the migration", async () => {
    const assessment: MigrationAssessment = {
      required: true,
      status: { state: "unknown", detail: "raw SQL" },
      command: { invocation: { file: "npm", args: ["run", "migrate"], display: "npm run migrate" }, source: "package.json script" },
    };

    const applied = scriptedAsk(false, true);
    expect(await coordinateMigration(configOf(sqlDir), assessment, applied.ask, sqlDir, scriptedRunner().run)).toMatchObject({ ok: true });
    expect(applied.questions[1]).toBe("Has this migration already been applied to your database?");

    const outstanding = await coordinateMigration(configOf(sqlDir), assessment, scriptedAsk(false, false).ask, sqlDir, scriptedRunner().run);
    expect(outstanding).toMatchObject({ ok: false, message: expect.stringContaining("still outstanding") });
  });

  test("raw SQL without a migration command: asks whether it was applied, never guesses a command", async () => {
    const assessment: MigrationAssessment = { required: true, status: { state: "unknown", detail: "raw SQL" } };
    const { ask, questions } = scriptedAsk(false);
    const { run, calls } = scriptedRunner();

    const outcome = await coordinateMigration(configOf(sqlDir), assessment, ask, sqlDir, run);

    expect(outcome.ok).toBe(false);
    expect(questions[0]).toContain("no migration command was found");
    expect(calls).toEqual([]);
  });
});

describe("acaraje update-schema migration approval", () => {
  // Adds a column to User, which needs the database to follow.
  function changedProject(orm: "prisma" | "pure-sql") {
    const dir = generatedProject({ orm });
    const next =
      orm === "prisma"
        ? sampleSchema("prisma").replace(/(model User \{[^}]*?)(\n\})/, "$1\n  nickname  String?$2")
        : sampleSchema("pure-sql").replace('"name" TEXT NOT NULL,\n  "role"', '"name" TEXT NOT NULL,\n  "phone" TEXT,\n  "role"');
    writeSchema(dir, orm, next);
    // A reviewed dry run, so the only questions left are about the migration.
    fs.writeFileSync(path.join(dir, "dry-run.txt"), "reviewed\n");
    return dir;
  }

  test("declining leaves parsed-schema.ts and every generated file untouched", async () => {
    const dir = changedProject("prisma");
    scriptShell(2);
    const before = snapshot(dir);

    const run = await runCommand("update-schema", dir, { confirms: [false] });

    expect(run.exitCodes).toEqual([1]);
    expect(run.questions).toEqual(['A database migration is required.\nRun "prisma db push --schema prisma/schema.prisma"?']);
    expect(snapshot(dir)).toEqual(before);
    expect(execSync).not.toHaveBeenCalled();
  });

  test("a failed migration leaves the panel untouched", async () => {
    const dir = changedProject("prisma");
    // check: pending; approved migration: fails.
    scriptShell(2, 1);
    const before = snapshot(dir);

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([1]);
    expect(run.output.join("\n")).toContain("failed (exit code 1)");
    expect(snapshot(dir)).toEqual(before);
  });

  test("an approved, successful migration lets the update advance parsed-schema.ts", async () => {
    const dir = changedProject("prisma");
    // check: pending; migration: ok; re-check: in sync.
    scriptShell(2, 0, 0);

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([]);
    const migration = shellCalls().find((call) => call[2].stdio === "inherit")!;
    expect(shown(migration)).toBe("prisma db push --schema prisma/schema.prisma");
    expect(migration[2].shell).toBe(false);
    expect(read(dir, "lib", "parsed-schema.ts")).toContain("nickname");
  });

  test("a migration the developer ran beforehand is not run again", async () => {
    const dir = changedProject("prisma");
    scriptShell(0);

    const run = await runCommand("update-schema", dir);

    expect(run.exitCodes).toEqual([]);
    expect(run.questions).toEqual([]);
    // The status check and client generation; no migration.
    expect(shellCalls().map((call) => shown(call).split(" ").slice(0, 3).join(" "))).toEqual([
      "prisma migrate diff",
      "prisma generate --schema",
    ]);
    expect(read(dir, "lib", "parsed-schema.ts")).toContain("nickname");
  });

  test("raw SQL: the update continues only once the developer confirms the migration was applied", async () => {
    const declined = changedProject("pure-sql");
    const before = snapshot(declined);
    expect((await runCommand("update-schema", declined, { confirms: [false] })).exitCodes).toEqual([1]);
    expect(snapshot(declined)).toEqual(before);

    const confirmed = changedProject("pure-sql");
    expect((await runCommand("update-schema", confirmed, { confirms: [true] })).exitCodes).toEqual([]);
    expect(read(confirmed, "lib", "parsed-schema.ts")).toContain("phone");
    expect(shellCalls()).toEqual([]);
  });

  test("blocking schema errors stop the update before any migration question", async () => {
    const dir = generatedProject({ orm: "prisma" });
    writeSchema(dir, "prisma", sampleSchema("prisma").replace(/provider\s*=\s*"postgresql"/, 'provider = "mysql"'));
    scriptShell(2);

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([1]);
    expect(run.questions).toEqual([]);
  });
});
