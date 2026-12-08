import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";

// Some CLI work needs the generated project's own code: its database client, its Better Auth
// instance. The CLI never loads a database driver itself. It writes a script into the project's
// scripts/ folder and runs it with the project's own tsx. The script prints one result line,
// prefixed with a marker, among whatever the libraries it loads log to stdout.

// The most a project script may print, stdout and stderr each. Results can be large (a database
// catalog with its routine definitions), far beyond spawnSync's 1 MiB default.
export const PROJECT_SCRIPT_OUTPUT_LIMIT = 64 * 1024 * 1024;

// Runs `node <args>` in the project. `input` is written to the process's stdin, never to a file
// or the command line. Output beyond `maxOutput` bytes stops the process and sets outputLimitExceeded.
export type NodeRunner = (
  args: string[],
  options: { cwd: string; input?: string; maxOutput?: number },
) => { exitCode: number | null; stdout: string; stderr: string; error?: string; outputLimitExceeded?: boolean };

export const runNode: NodeRunner = (args, { cwd, input, maxOutput = PROJECT_SCRIPT_OUTPUT_LIMIT }) => {
  const result = spawnSync(process.execPath, args, { cwd, input, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: maxOutput });
  return {
    exitCode: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error?.message,
    outputLimitExceeded: (result.error as NodeJS.ErrnoException | undefined)?.code === "ENOBUFS",
  };
};

const byteSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${bytes / (1024 * 1024)} MiB` : `${bytes / 1024} KiB`);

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
  /** Bytes of output read at most (PROJECT_SCRIPT_OUTPUT_LIMIT unless given). */
  outputLimit?: number;
};

// Runs one command of a project script and returns its parsed result line. A script that couldn't
// start, or that crashed without printing a result, is reported as `{ ok: false, error }` with the
// end of its output.
export function runProjectScript<Result>(
  script: string,
  marker: string,
  command: string,
  { baseDir = process.cwd(), input, run = runNode, outputLimit = PROJECT_SCRIPT_OUTPUT_LIMIT }: ProjectScriptOptions = {},
): Result | { ok: false; error: string } {
  const tsx = tsxCli(baseDir);
  if (!tsx) return { ok: false, error: "tsx is not installed in this project's node_modules; run npm install" };

  const outcome = run([tsx, script, command], { cwd: baseDir, input, maxOutput: outputLimit });
  if (outcome.outputLimitExceeded) {
    return { ok: false, error: `${script} ${command} printed more than ${byteSize(outputLimit)}, the most Acaraje reads from a project script.` };
  }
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
