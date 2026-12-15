import fs from "fs";
import path from "path";

import { cleanupProjects, generatedProject } from "../helpers/generated-project";
import { typeCheckPanel } from "../helpers/type-check";

// Regression: Data Import's lib/import/values.ts computed its BigInt bounds with **, which TypeScript
// refuses below an ES2016 target. Generated panels compile with target es5, so every panel's
// `next build` failed, while the suite's type check passed because it compiled generated code at
// ES2022. Generated code must compile below ES2016, and the check must catch code that doesn't.

jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execSync: jest.fn(),
  spawnSync: jest.fn(() => ({ status: 0, stdout: "", stderr: "" })),
}));
jest.setTimeout(120000);
afterAll(cleanupProjects);

test("the type check refuses ES2016 syntax in generated code, as a panel's build does", () => {
  const dir = generatedProject({ orm: "pure-sql", api: "rest" });
  fs.appendFileSync(path.join(dir, "lib", "import", "values.ts"), "\nexport const deliberatePower = BigInt(2) ** BigInt(3);\n");

  expect(typeCheckPanel(dir)).toContain("error TS2791");
});

test.each([["prisma"], ["pure-sql"]] as const)("generated %s panel code, Data Import included, compiles below ES2016", (orm) => {
  expect(typeCheckPanel(generatedProject({ orm, api: "rest" }))).toBe("");
});
