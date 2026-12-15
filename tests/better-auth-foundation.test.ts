import fs from "fs";
import os from "os";
import path from "path";

import { PROJECT_SCRIPT_OUTPUT_LIMIT } from "../src/shared/project-script";
import { AUTH_SCRIPT, NodeRunner, readEnvFile, runAuthScript, writeBetterAuthFoundation } from "../src/auth/foundation";
import { databaseCheckFailedMessage, missingStructuresMessage } from "../src/auth/messages";
import { ResolvedBetterAuth, validateBetterAuth } from "../src/auth/validate";
import { AUTH_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-auth";
import { PRISMA_STANDARD, SQLITE_STANDARD, authConfig, cleanupSchemas, parse } from "./helpers/better-auth-fixtures";
import { typeCheckBetterAuth } from "./helpers/type-check";

jest.setTimeout(120000);

const tmpDirs: string[] = [];
afterAll(() => {
  cleanupSchemas();
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmp(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-ba-foundation-"));
  tmpDirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf-8");

function resolve(orm: "prisma" | "pure-sql", overrides: Record<string, unknown> = {}, schemaText?: string): ResolvedBetterAuth {
  const schema = orm === "prisma" ? parse(schemaText ?? PRISMA_STANDARD, "prisma") : parse(schemaText ?? SQLITE_STANDARD, "sqlite");
  const database = orm === "prisma" ? { orm } : { orm, provider: "sqlite" as const };
  const result = validateBetterAuth(authConfig(overrides, orm), schema, database);
  if (!result.ok) throw new Error(result.issues.join("\n"));
  return result.resolved;
}

function foundation(orm: "prisma" | "pure-sql", overrides: Record<string, unknown> = {}, files: Record<string, string> = {}) {
  const dir = tmp(files);
  writeBetterAuthFoundation({ resolved: resolve(orm, overrides), orm, api: "rest", storage: { provider: "minio", docker: false } }, dir);
  return dir;
}

describe("writeBetterAuthFoundation", () => {
  test("writes the Better Auth instance, the auth script, the database client and the project setup", () => {
    const dir = foundation("prisma");

    for (const file of ["package.json", "tsconfig.json", ".env", "lib/prisma.ts", "lib/auth/better-auth.ts", AUTH_SCRIPT]) {
      expect(fs.existsSync(path.join(dir, file))).toBe(true);
    }
    const pkg = JSON.parse(read(dir, "package.json"));
    expect(pkg.dependencies["better-auth"]).toBe("^1.7.29");
    expect(pkg.devDependencies.tsx).toBeDefined();
  });

  test("configures Better Auth from the design: Prisma model names, read-only access field, no public sign-up", () => {
    const auth = read(foundation("prisma"), "lib/auth/better-auth.ts");

    expect(auth).toContain('prismaAdapter(prisma, { provider: "postgresql" })');
    expect(auth).toContain("disableSignUp: true");
    // Prisma's client addresses the model User as prisma.user.
    expect(auth).toMatch(/user: \{\n\s+modelName: "user",/);
    expect(auth).toMatch(/verification: \{\n\s+modelName: "verification",/);
    expect(auth).toContain('additionalFields: { role: { type: "string", required: false, input: false } }');
    // Email sign-in only: no username plugin, Better Auth's own ids.
    expect(auth).not.toContain("username(");
    expect(auth).not.toContain("generateId");
    // nextCookies() must be the last plugin.
    expect(auth).toMatch(/plugins: \[[^\]]*nextCookies\(\),?\s*\]/);
  });

  test("uses table names, database-assigned ids and the username plugin's mapping for raw SQL", () => {
    const auth = read(
      foundation("pure-sql", { signIn: { identifiers: ["username"] }, models: { user: { fields: { displayUsername: null } } } }),
      "lib/auth/better-auth.ts",
    );

    expect(auth).toContain('database: { db, type: "sqlite" }');
    expect(auth).toMatch(/user: \{\n\s+modelName: "User",/);
    expect(auth).toContain('generateId: "serial"');
    expect(auth).toContain('username({ displayUsername: false, schema: { user: { fields: { username: "username" } } } })');
    // The plugin owns the username fields, so the user model doesn't list them again.
    expect(auth.slice(auth.indexOf("user: {"), auth.indexOf("session: {"))).not.toContain("username");
  });

  test("creates the first administrator with the design's access field and identifiers", () => {
    const emailOnly = read(foundation("prisma"), AUTH_SCRIPT);
    expect(emailOnly).toContain('const ACCESS_FIELD = "role";');
    expect(emailOnly).toContain('const ALLOWED_ACCESS_VALUES: string[] = ["ADMIN"];');
    expect(emailOnly).toContain("const USES_USERNAME = false;");
    expect(emailOnly).toContain('case "create-admin":');
    // It reads the administrator from stdin, and never writes the password anywhere itself.
    expect(emailOnly).toContain("readFileSync(0,");
    expect(emailOnly).not.toMatch(/writeFile/);

    expect(read(foundation("prisma", { signIn: { identifiers: ["username"] } }), AUTH_SCRIPT)).toContain("const USES_USERNAME = true;");
  });

  test("probes the database through Prisma, which Better Auth's own check doesn't reach", () => {
    expect(read(foundation("prisma"), AUTH_SCRIPT)).toContain("probeDatabase");
    expect(read(foundation("pure-sql"), AUTH_SCRIPT)).not.toContain("probeDatabase");
  });

  test.each([
    ["prisma, email", "prisma", {}],
    ["prisma, email and username", "prisma", { signIn: { identifiers: ["email", "username"] } }],
    ["sqlite, username without a display username", "pure-sql", { signIn: { identifiers: ["username"] }, models: { user: { fields: { displayUsername: null } } } }],
    ["sqlite, email", "pure-sql", {}],
  ] as const)("type-checks against Better Auth's own types (%s)", (_label, orm, overrides) => {
    expect(typeCheckBetterAuth(foundation(orm, overrides))).toBe("");
  });

  test("the type check really compiles: a wrong Better Auth option is reported", () => {
    const dir = foundation("prisma");
    const file = path.join(dir, "lib", "auth", "better-auth.ts");
    fs.writeFileSync(file, read(dir, "lib/auth/better-auth.ts").replace("disableSignUp: true", 'disableSignUp: "no"'));

    expect(typeCheckBetterAuth(dir)).toContain("lib/auth/better-auth.ts(");
  });

  test("writes a Better Auth .env without admin credentials, keeping an existing database URL and secret", () => {
    const fresh = read(foundation("pure-sql"), ".env");
    expect(fresh).toMatch(/^BETTER_AUTH_SECRET=\S{40,}$/m);
    expect(fresh).toContain("BETTER_AUTH_URL=http://localhost:3000");
    expect(fresh).toContain('DATABASE_URL="file:./dev.db"');
    expect(fresh).not.toContain("ACARAJE_ADMIN");

    const existing = 'DATABASE_URL="file:./custom.db"\nBETTER_AUTH_SECRET=kept-secret-value\nBETTER_AUTH_URL=https://admin.example.com\n';
    const rerun = read(foundation("pure-sql", {}, { ".env": existing }), ".env");
    expect(rerun).toContain('DATABASE_URL="file:./custom.db"');
    expect(rerun).toContain("BETTER_AUTH_SECRET=kept-secret-value");
    expect(rerun).toContain("BETTER_AUTH_URL=https://admin.example.com");
  });
});

describe("readEnvFile", () => {
  test("reads KEY=value lines as written, ignoring comments", () => {
    const dir = tmp({ ".env": '# comment\nDATABASE_URL="postgres://x"\n  SPACED = value \nexport_not=1\n' });
    expect(readEnvFile(dir)).toEqual({ DATABASE_URL: '"postgres://x"', SPACED: "value", export_not: "1" });
    expect(readEnvFile(tmp())).toEqual({});
  });
});

describe("runAuthScript", () => {
  // A project with tsx installed, as npm install leaves it.
  function withTsx(): string {
    return tmp({
      "node_modules/tsx/package.json": JSON.stringify({ name: "tsx", bin: { tsx: "./dist/cli.mjs" } }),
      "node_modules/tsx/dist/cli.mjs": "",
    });
  }
  const runner = (result: Partial<ReturnType<NodeRunner>>) =>
    jest.fn<ReturnType<NodeRunner>, Parameters<NodeRunner>>(() => ({ exitCode: 0, stdout: "", stderr: "", ...result }));

  test("runs the script with the project's tsx and reads the result line among other output", () => {
    const dir = withTsx();
    const run = runner({ stdout: `[Better Auth] warning\n${AUTH_SCRIPT_RESULT_MARKER}{"ok":false,"problems":["Table \\"User\\" is missing."]}\n` });

    const result = runAuthScript("check", { baseDir: dir, input: "secret", run });

    expect(result).toEqual({ ok: false, problems: ['Table "User" is missing.'] });
    expect(run).toHaveBeenCalledWith([path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), AUTH_SCRIPT, "check"], {
      cwd: dir,
      input: "secret",
      maxOutput: PROJECT_SCRIPT_OUTPUT_LIMIT,
    });
  });

  test("reports a crash without a result line with its exit code and last output", () => {
    const run = runner({ exitCode: 1, stdout: "starting\n", stderr: "Error: Cannot find module 'better-auth'\n" });

    const result = runAuthScript("check", { baseDir: withTsx(), run });

    expect(result).toEqual({ ok: false, error: expect.stringContaining("exited with code 1") });
    expect(result.ok === false && "error" in result && result.error).toContain("Cannot find module 'better-auth'");
  });

  test("reports a script that couldn't start, and a project without tsx", () => {
    expect(runAuthScript("check", { baseDir: withTsx(), run: runner({ exitCode: null, error: "spawn ENOENT" }) })).toEqual({
      ok: false,
      error: "spawn ENOENT",
    });
    const run = runner({});
    expect(runAuthScript("check", { baseDir: tmp(), run })).toEqual({ ok: false, error: expect.stringContaining("tsx is not installed") });
    expect(run).not.toHaveBeenCalled();
  });
});

describe("database check messages", () => {
  test("list every problem, say nothing was changed, and explain how to resume", () => {
    const message = missingStructuresMessage(['Table "Session" is missing.', 'Table "User" is missing column "role".'], "pure-sql");

    expect(message).toContain('  - Table "Session" is missing.');
    expect(message).toContain('  - Table "User" is missing column "role".');
    expect(message).toContain("nothing was changed in the database");
    expect(message).toContain("npx acaraje init");
    expect(missingStructuresMessage(["x"], "prisma")).toContain("npx prisma db push");
    expect(databaseCheckFailedMessage("connect ECONNREFUSED")).toContain("DATABASE_URL");
  });
});
