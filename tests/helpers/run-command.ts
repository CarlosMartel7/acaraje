import path from "path";

/**
 * Runs a CLI command module (src/commands/<command>.ts) inside `cwd` with @clack/prompts replaced by a
 * recording mock, since every generator writes relative to process.cwd(). `confirms` answers each
 * p.confirm() call in order (an answer left out counts as "no", the default every prompt uses).
 * process.exit() is turned into a thrown error and recorded, so a command that stops early ends
 * the run instead of killing the test process.
 */
export type CommandRun = {
  exitCodes: (number | undefined)[];
  prompts: ReturnType<typeof promptsMock>;
  // Everything the command printed through p.log.*, p.cancel, p.note and p.outro, in order.
  output: string[];
  // The message of every p.confirm() the command asked, in order.
  questions: string[];
};

function promptsMock(confirms: boolean[], output: string[], questions: string[]) {
  const record = (...args: unknown[]) => {
    output.push(args.filter((arg) => typeof arg === "string").join("\n"));
  };
  return {
    intro: jest.fn(),
    outro: jest.fn(record),
    cancel: jest.fn(record),
    note: jest.fn(record),
    isCancel: jest.fn(() => false),
    confirm: jest.fn(async ({ message }: { message: string }) => {
      questions.push(message);
      return confirms.shift() ?? false;
    }),
    log: {
      info: jest.fn(record),
      warn: jest.fn(record),
      error: jest.fn(record),
      success: jest.fn(record),
      step: jest.fn(record),
      message: jest.fn(record),
    },
  };
}

export async function runCommand(
  command: string,
  cwd: string,
  { args = [], confirms = [] }: { args?: unknown[]; confirms?: boolean[] } = {},
): Promise<CommandRun> {
  jest.resetModules();
  const output: string[] = [];
  const questions: string[] = [];
  const prompts = promptsMock([...confirms], output, questions);
  jest.doMock("@clack/prompts", () => prompts);

  const exitCodes: (number | undefined)[] = [];
  const exit = jest.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exitCodes.push(code);
    throw new Error(`process.exit(${code})`);
  }) as never);

  const originalCwd = process.cwd();
  process.chdir(cwd);
  try {
    await require(path.join(__dirname, "..", "..", "src", "commands", command)).default(...args);
  } catch (error) {
    if (!String(error).includes("process.exit(")) throw error;
  } finally {
    process.chdir(originalCwd);
    exit.mockRestore();
  }

  return { exitCodes, prompts, output, questions };
}
