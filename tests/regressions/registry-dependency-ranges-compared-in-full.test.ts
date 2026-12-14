import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../../src/steps/generate-components";
import writePackageJson from "../../templates/config/package.json";
import { runCommand } from "../helpers/run-command";

// Regression (PR #46 audit, finding 3): a declared range was compared with the catalog's by its
// lowest major version only, so Recharts "~3.2.0" (3.2 releases only) counted as satisfying the
// "^3.11.3" the components need. Both `component add` and `whiteboard add` reported the project
// ready, with no warning that the versions it allows are older than the components need.

jest.setTimeout(120000);

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** A generated panel whose package.json declares recharts as `recharts`. */
function panel(recharts: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-dependency-ranges-"));
  dirs.push(dir);
  const pkg = JSON.parse(writePackageJson("sqlite").toString());
  pkg.dependencies = { ...pkg.dependencies, recharts, "react-is": "^19.0.0" };
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  generateComponents("School Admin", "rest", dir);
  fs.mkdirSync(path.join(dir, "app", "school-admin", "dashboard"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "acaraje-design.json"),
    JSON.stringify({ PANEL: { config: { name: "School Admin" } }, DATABASE: { config: { orm: "prisma" } } }),
  );
  return dir;
}

const COMMANDS = {
  "component add": (dir: string) => runCommand("component", dir, { args: [["line-chart"]] }),
  "whiteboard add": (dir: string) => runCommand("whiteboard", dir),
};

describe.each(Object.keys(COMMANDS) as (keyof typeof COMMANDS)[])("%s", (command) => {
  const run = COMMANDS[command];

  test("a range with no version the components need is reported, and package.json is kept", async () => {
    for (const recharts of ["~3.2.0", "^2.15.0"]) {
      const dir = panel(recharts);
      const before = fs.readFileSync(path.join(dir, "package.json"), "utf-8");
      const output = (await run(dir)).output.join("\n");
      expect(output).toContain(`recharts: the project declares ${recharts}, which allows none of the versions the components need (^3.11.3)`);
      expect(fs.readFileSync(path.join(dir, "package.json"), "utf-8")).toBe(before);
    }
  });

  test("a range that also allows older versions is reported, and package.json is kept", async () => {
    const dir = panel("^3.0.0");
    const before = fs.readFileSync(path.join(dir, "package.json"), "utf-8");
    const output = (await run(dir)).output.join("\n");
    expect(output).toContain("recharts: the project declares ^3.0.0, which also allows versions the components don't support; they need ^3.11.3");
    expect(fs.readFileSync(path.join(dir, "package.json"), "utf-8")).toBe(before);
  });

  test("a range within the components' range is accepted silently", async () => {
    for (const recharts of ["^3.11.3", "^3.12.0", "3.12.1"]) {
      const output = (await run(panel(recharts))).output.join("\n");
      expect(output).not.toContain("recharts:");
    }
  });
});
