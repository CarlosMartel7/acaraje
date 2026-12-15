import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../../src/steps/generate-components";
import writePackageJson from "../../templates/config/package.json";
import { runCommand } from "../helpers/run-command";

// Regression (PR #46 audit, finding 4): in a panel without package.json, `whiteboard add` wrote
// the editor and exited successfully although it couldn't add the packages the editor needs, and
// a retry after fixing package.json created a second, numbered instance.

jest.setTimeout(120000);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-whiteboard-add-no-package-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
generateComponents("School Admin", "rest", dir);
fs.mkdirSync(path.join(dir, "app", "school-admin", "dashboard"), { recursive: true });
fs.writeFileSync(
  path.join(dir, "acaraje-design.json"),
  JSON.stringify({ PANEL: { config: { name: "School Admin" } }, DATABASE: { config: { orm: "prisma" } } }),
);
const instances = () => fs.readdirSync(path.join(dir, "app", "school-admin")).filter((name) => name.startsWith("whiteboard")).sort();

test("without package.json the command fails and generates nothing", async () => {
  const run = await runCommand("whiteboard", dir);
  expect(run.exitCodes).toEqual([1]);
  expect(run.output.join("\n")).toContain("No package.json in");
  expect(instances()).toEqual([]);
});

test("after package.json is restored, a retry produces one complete instance", async () => {
  fs.writeFileSync(path.join(dir, "package.json"), writePackageJson("sqlite").toString());
  const run = await runCommand("whiteboard", dir);
  expect(run.exitCodes).toEqual([]);
  expect(instances()).toEqual(["whiteboard"]);
  expect(fs.existsSync(path.join(dir, "app", "school-admin", "whiteboard", "_components", "editor.tsx"))).toBe(true);
  expect(JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf-8")).dependencies.recharts).toBe("^3.11.3");
});

test("a package.json that can't be updated also fails before anything is generated", async () => {
  fs.writeFileSync(path.join(dir, "package.json"), "{ not json");
  const run = await runCommand("whiteboard", dir);
  expect(run.exitCodes).toEqual([1]);
  expect(instances()).toEqual(["whiteboard"]);
});
