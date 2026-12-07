import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";

// Some CLI work needs the generated project's own code: its database client, its Better Auth
// instance. The CLI never loads a database driver itself. It writes a script into the project's
// scripts/ folder and runs it with the project's own tsx. The script prints one result line,
// prefixed with a marker, among whatever the libraries it loads log to stdout.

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

const lastLines = (text: string, count = 5) => text.trim().split(/\r?\n/).slice(-count).join("\n");

export type ProjectScriptOptions = {
  baseDir?: string;
  input?: string;
  run?: NodeRunner;
};

// Runs one command of a project script and returns its parsed result line. A script that couldn't
// start, or that crashed without printing a result, is reported as `{ ok: false, error }` with the
// end of its output.
export function runProjectScript<Result>(
  script: string,
  marker: string,
  command: string,
  { baseDir = process.cwd(), input, run = runNode }: ProjectScriptOptions = {},
): Result | { ok: false; error: string } {
  const tsx = tsxCli(baseDir);
  if (!tsx) return { ok: false, error: "tsx is not installed in this project's node_modules; run npm install" };

  const outcome = run([tsx, script, command], { cwd: baseDir, input });
  if (outcome.error) return { ok: false, error: outcome.error };

  const line = outcome.stdout
    .split(/\r?\n/)
    .reverse()
    .find((candidate) => candidate.startsWith(marker));
  if (line) {
    try {
      return JSON.parse(line.slice(marker.length)) as Result;
    } catch {
      // Fall through to the generic report below.
    }
  }
  const output = lastLines(`${outcome.stdout}\n${outcome.stderr}`);
  return { ok: false, error: `${script} ${command} exited with code ${outcome.exitCode}${output ? `:\n${output}` : ""}` };
}
