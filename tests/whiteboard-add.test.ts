import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../src/steps/generate-components";
import writePackageJson from "../templates/config/package.json";
import { runCommand } from "./helpers/run-command";
import { typeCheckReact } from "./helpers/registry-type-check";

jest.setTimeout(120000);

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** An existing panel generated with PANEL.config.whiteboard left false. */
function panel(design: Record<string, unknown> = { whiteboard: false }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-whiteboard-add-"));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, "package.json"), writePackageJson("sqlite").toString());
  generateComponents("School Admin", "rest", dir);
  fs.mkdirSync(path.join(dir, "app", "school-admin", "dashboard"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "acaraje-design.json"),
    JSON.stringify({ PANEL: { config: { name: "School Admin", ...design } }, DATABASE: { config: { orm: "prisma" } } }),
  );
  return dir;
}

const add = (dir: string) => runCommand("whiteboard", dir);
const output = (run: Awaited<ReturnType<typeof add>>) => run.output.join("\n");

test("adds numbered instances to a panel generated without one, preserving earlier ones and their exports", async () => {
  const dir = panel();
  const first = await add(dir);
  expect(first.exitCodes).toEqual([]);
  expect(output(first)).toContain("Created app/school-admin/whiteboard/");
  expect(output(first)).toContain("Added to package.json (run `npm install`): react-is@^19.0.0, recharts@^3.11.3");
  expect(output(first)).toContain("Open /school-admin/whiteboard while `npm run dev` runs.");

  // A page exported into the first instance, and an edit to its editor, must survive later adds.
  const exported = path.join(dir, "app", "school-admin", "whiteboard", "page-1", "page.tsx");
  fs.mkdirSync(path.dirname(exported));
  fs.writeFileSync(exported, "export default function Page() { return null; }\n");
  fs.appendFileSync(path.join(dir, "app", "school-admin", "whiteboard", "page.tsx"), "// edited\n");
  const before = fs.readFileSync(path.join(dir, "app", "school-admin", "whiteboard", "page.tsx"), "utf-8");
  const pkgBefore = fs.readFileSync(path.join(dir, "package.json"), "utf-8");

  const second = await add(dir);
  const third = await add(dir);
  expect(output(second)).toContain("Open /school-admin/whiteboard-1 while");
  expect(output(third)).toContain("Open /school-admin/whiteboard-2 while");
  expect(output(second)).not.toContain("Added to package.json");
  expect(fs.readFileSync(path.join(dir, "package.json"), "utf-8")).toBe(pkgBefore);

  expect(fs.readFileSync(exported, "utf-8")).toBe("export default function Page() { return null; }\n");
  expect(fs.readFileSync(path.join(dir, "app", "school-admin", "whiteboard", "page.tsx"), "utf-8")).toBe(before);
  for (const folder of ["whiteboard-1", "whiteboard-2"]) {
    expect(fs.existsSync(path.join(dir, "app", "school-admin", folder, "_components", "charts", "pie-chart.tsx"))).toBe(true);
  }
  // Numbered instances are complete copies with the same relative layout: they compile on their own.
  fs.rmSync(path.join(dir, "app", "school-admin", "whiteboard"), { recursive: true });
  expect(typeCheckReact(dir, ["app/school-admin/whiteboard-1/**/*.tsx", "app/school-admin/whiteboard-2/**/*.ts"])).toBe("");
});

test("works whatever the initial flag said, and fills the first free name", async () => {
  const dir = panel({ whiteboard: true });
  fs.mkdirSync(path.join(dir, "app", "school-admin", "whiteboard"));
  fs.mkdirSync(path.join(dir, "app", "school-admin", "whiteboard-2"));
  const run = await add(dir);
  expect(output(run)).toContain("Created app/school-admin/whiteboard-1/");
});

test("refuses without a readable design file or a generated panel", async () => {
  const noDesign = panel();
  fs.rmSync(path.join(noDesign, "acaraje-design.json"));
  const missing = await add(noDesign);
  expect(missing.exitCodes).toEqual([1]);
  expect(output(missing)).toContain("Cannot locate the panel through acaraje-design.json");

  const noPanel = panel();
  fs.rmSync(path.join(noPanel, "app"), { recursive: true });
  const ungenerated = await add(noPanel);
  expect(ungenerated.exitCodes).toEqual([1]);
  expect(output(ungenerated)).toContain("No generated panel at app/school-admin/. Run `npx acaraje init` first.");
  expect(fs.existsSync(path.join(noPanel, "app"))).toBe(false);
});
