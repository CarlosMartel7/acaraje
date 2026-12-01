import { cleanupProjects, generatedProject } from "../helpers/generated-project";
import { typeCheckPanel } from "../helpers/type-check";

// Regression (PR #14 re-audit, finding 8): the generated-panel type check could pass without ever
// running the compiler. Its suite mocked all of child_process, and the helper turned the resulting
// launch failure — and any nonzero exit without output — into an empty, "clean" result. A compiler
// that can't start must fail loudly, and a nonzero exit is a failure even when it prints nothing.
//
// Everything in child_process stays real except execFileSync, which each test scripts.
const mockExecFileSync = jest.fn();
jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execFileSync: (...args: unknown[]) => mockExecFileSync(...args),
}));

afterAll(cleanupProjects);

test("a compiler that can't be launched throws instead of passing", () => {
  const dir = generatedProject({ orm: "pure-sql" });
  mockExecFileSync.mockImplementationOnce(() => {
    throw Object.assign(new Error("spawn tsc ENOENT"), { code: "ENOENT" });
  });

  expect(() => typeCheckPanel(dir)).toThrow("spawn tsc ENOENT");
});

test("a nonzero exit with no output is still a failure", () => {
  const dir = generatedProject({ orm: "pure-sql" });
  mockExecFileSync.mockImplementationOnce(() => {
    throw Object.assign(new Error("Command failed"), { status: 2, stdout: "", stderr: "" });
  });

  expect(typeCheckPanel(dir)).toBe("tsc exited with code 2 without printing a diagnostic");
});
