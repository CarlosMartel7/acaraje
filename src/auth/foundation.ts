import { spawnSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";

import writeBetterAuthServer from "../../templates/lib/auth/better-auth";
import { writePanelAccess } from "../../templates/lib/auth/better-auth-panel";
import writeAuthScript, { AUTH_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-auth";
import { StorageProvider } from "../../templates/config/docker-compose.yml";
import { writeBetterAuthEnvFile } from "../../templates/config/.env";
import writePackageJson from "../../templates/config/package.json";
import writeTsconfigJson from "../../templates/config/tsconfig.json";
import { ApiLayer } from "../shared/api-layer";
import { generateDatabaseClient } from "../steps/generate-crud";
import { ResolvedBetterAuth } from "./validate";

// A Better Auth panel signs in through lib/auth/better-auth.ts, and `acaraje init` needs that same
// instance before the panel exists: to check the database and to create the first administrator.
// So init first writes this foundation (the project's dependencies, its database client, the
// Better Auth instance and scripts/acaraje-auth.ts), installs it, and runs the script with the
// project's own tsx. The CLI itself never loads Better Auth or a database driver.

export const AUTH_SCRIPT = path.join("scripts", "acaraje-auth.ts");

export type FoundationOptions = {
  resolved: ResolvedBetterAuth;
  orm: "prisma" | "pure-sql";
  api: ApiLayer;
  storage: StorageProvider;
};

// KEY=value lines of an existing .env, values exactly as written (quotes included).
export function readEnvFile(baseDir: string): Record<string, string> {
  let text: string;
  try {
    text = fs.readFileSync(path.join(baseDir, ".env"), "utf-8");
  } catch {
    return {};
  }
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (match) values[match[1]] = match[2].trim();
  }
  return values;
}

// The .env a Better Auth panel runs with. Running init again keeps the database URL, signing
// secret and URL already there, so it checks and writes the same database every time.
export function betterAuthEnv(resolved: ResolvedBetterAuth, storage: StorageProvider, baseDir: string): string {
  const existing = readEnvFile(baseDir);
  return writeBetterAuthEnvFile(resolved.provider, storage, {
    databaseUrl: existing.DATABASE_URL || undefined,
    secret: existing.BETTER_AUTH_SECRET || crypto.randomBytes(32).toString("base64"),
    url: existing.BETTER_AUTH_URL || undefined,
  }).toString();
}

export function writeBetterAuthFoundation(options: FoundationOptions, baseDir: string = process.cwd()): void {
  const { resolved, orm, api, storage } = options;
  const write = (file: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(baseDir, file)), { recursive: true });
    fs.writeFileSync(path.join(baseDir, file), content);
  };

  write("package.json", writePackageJson(resolved.provider, api, "better-auth").toString());
  // tsx resolves the "@/..." imports through its paths.
  write("tsconfig.json", writeTsconfigJson().toString());
  write(".env", betterAuthEnv(resolved, storage, baseDir));
  generateDatabaseClient(orm, resolved.provider, baseDir);
  write(path.join("lib", "auth", "better-auth.ts"), writeBetterAuthServer(resolved, orm).toString());
  write(path.join("lib", "auth", "access.ts"), writePanelAccess(resolved.config.access).toString());
  write(AUTH_SCRIPT, writeAuthScript(resolved, orm).toString());
}

// Runs `node <args>` in the project. `input` is written to the process's stdin, never to a file
// or the command line.
export type NodeRunner = (
  args: string[],
  options: { cwd: string; input?: string },
) => { exitCode: number | null; stdout: string; stderr: string; error?: string };

export const runNode: NodeRunner = (args, { cwd, input }) => {
  const result = spawnSync(process.execPath, args, { cwd, input, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] });
  return {
    exitCode: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error?.message,
  };
};

// The project's own tsx CLI (node_modules/tsx), run through Node so no shell is involved.
function tsxCli(baseDir: string): string | undefined {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(baseDir, "node_modules", "tsx", "package.json"), "utf-8"));
    const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.tsx;
    if (typeof bin !== "string") return undefined;
    const file = path.join(baseDir, "node_modules", "tsx", bin);
    return fs.existsSync(file) ? file : undefined;
  } catch {
    return undefined;
  }
}

export type AuthScriptResult =
  | { ok: true }
  // check: what the database is missing.
  | { ok: false; problems: string[] }
  // create-admin: identifiers that already belong to an account (left unchanged).
  | { ok: false; conflicts: string[] }
  | { ok: false; error: string };

const lastLines = (text: string, count = 5) => text.trim().split(/\r?\n/).slice(-count).join("\n");

// Runs one command of scripts/acaraje-auth.ts and reads its result line. A script that couldn't
// start or crashed without a result is reported as an error with the end of its output.
export function runAuthScript(
  command: string,
  { baseDir = process.cwd(), input, run = runNode }: { baseDir?: string; input?: string; run?: NodeRunner } = {},
): AuthScriptResult {
  const tsx = tsxCli(baseDir);
  if (!tsx) return { ok: false, error: "tsx is not installed in this project's node_modules; run npm install" };

  const outcome = run([tsx, AUTH_SCRIPT, command], { cwd: baseDir, input });
  if (outcome.error) return { ok: false, error: outcome.error };

  const line = outcome.stdout
    .split(/\r?\n/)
    .reverse()
    .find((candidate) => candidate.startsWith(AUTH_SCRIPT_RESULT_MARKER));
  if (line) {
    try {
      return JSON.parse(line.slice(AUTH_SCRIPT_RESULT_MARKER.length)) as AuthScriptResult;
    } catch {
      // Fall through to the generic report below.
    }
  }
  const output = lastLines(`${outcome.stdout}\n${outcome.stderr}`);
  return { ok: false, error: `${AUTH_SCRIPT} ${command} exited with code ${outcome.exitCode}${output ? `:\n${output}` : ""}` };
}
