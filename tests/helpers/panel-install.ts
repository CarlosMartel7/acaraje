import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

import { tempDir } from "../audit-db/databases";

// What a generated panel installs that the CLI doesn't have, for the opt-in suites that run panels
// on real databases (tests/trigger-db, tests/view-db): the Prisma CLI and client and better-sqlite3,
// installed once per test file from the network, and a node_modules that links them in front of
// the CLI's own dependencies.

// The versions generated panels depend on (templates/config/package.json.ts).
const PRISMA_VERSION = "5.22.0";
const BETTER_SQLITE3_VERSION = "12.6.0";

const REPO_MODULES = path.resolve(__dirname, "..", "..", "node_modules");

let dependencies: string | undefined;
const prismaInstalls = new Map<string, string>();

/** The packages generated panels install that the CLI doesn't have (network), once per test file. */
export function panelDependencies(): string {
  if (dependencies) return dependencies;
  const dir = tempDir("panel-deps");
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "panel-deps", private: true }));
  execFileSync("npm", ["install", "--no-audit", "--no-fund", `prisma@${PRISMA_VERSION}`, `@prisma/client@${PRISMA_VERSION}`, `better-sqlite3@${BETTER_SQLITE3_VERSION}`], {
    cwd: dir,
    stdio: "pipe",
  });
  dependencies = dir;
  return dir;
}

/**
 * The dependencies with a Prisma client generated for `schema`, one copy per `key`: @prisma/client
 * loads the client generated next to it, so panels on different schemas can't share one.
 */
export function prismaInstall(key: string, schema: string): string {
  const existing = prismaInstalls.get(key);
  if (existing) return existing;
  const dir = tempDir(`panel-prisma-${key}`);
  fs.cpSync(path.join(panelDependencies(), "node_modules"), path.join(dir, "node_modules"), { recursive: true, verbatimSymlinks: true });
  const file = path.join(dir, "schema.prisma");
  fs.writeFileSync(file, schema);
  execFileSync(path.join(dir, "node_modules", ".bin", "prisma"), ["generate", "--schema", file], { cwd: dir, stdio: "pipe" });
  prismaInstalls.set(key, dir);
  return dir;
}

/** The Prisma CLI of an install made by prismaInstall. */
export function prismaCli(install: string): string {
  return path.join(install, "node_modules", ".bin", "prisma");
}

/** node_modules for the panel: the extra packages first, then every CLI dependency they don't shadow. */
export function linkModules(dir: string, extra: string): void {
  const target = path.join(dir, "node_modules");
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target);
  for (const source of [path.join(extra, "node_modules"), REPO_MODULES]) {
    for (const entry of fs.readdirSync(source)) {
      if (entry === ".bin" || fs.existsSync(path.join(target, entry))) continue;
      fs.symlinkSync(path.join(source, entry), path.join(target, entry));
    }
  }
}

/** The tsconfig the panel's scripts run under (tsx resolves "@/..." through it). */
export function writePanelTsconfig(dir: string): void {
  fs.writeFileSync(
    path.join(dir, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./*"] }, module: "esnext", moduleResolution: "bundler", target: "es2022", strict: true } }),
  );
}
