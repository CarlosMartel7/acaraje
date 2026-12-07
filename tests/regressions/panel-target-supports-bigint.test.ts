import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import { generateConfigFiles } from "../../src/steps/generate-config-files";
import writeImportMetadata from "../../templates/lib/import/metadata";
import writeImportValues from "../../templates/lib/import/values";

// PR #24 audit, finding 1: generated panels targeted ES5 while lib/import/values.ts computes the
// BigInt column bounds with `**` on bigint values. `next build` type-checks with the panel's own
// tsconfig, so a fresh panel failed with TS2791 ("Exponentiation cannot be performed on 'bigint'
// values unless the 'target' option is set to 'es2016' or later"). BigInt itself is ES2020, so the
// panel's target must be at least that.
const TARGETS = ["es3", "es5", "es2015", "es2016", "es2017", "es2018", "es2019", "es2020", "es2021", "es2022", "es2023", "es2024", "esnext"];
const ROOT = path.join(__dirname, "..", "..");

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function generatedTarget(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-regression-target-"));
  tmpDirs.push(dir);
  generateConfigFiles("Acaraje", "sqlite", "minio", false, "admin", "password", "rest", dir);
  return JSON.parse(fs.readFileSync(path.join(dir, "tsconfig.json"), "utf-8")).compilerOptions.target.toLowerCase();
}

test("the generated tsconfig targets a version with BigInt", () => {
  const target = generatedTarget();
  expect(TARGETS).toContain(target);
  expect({ target, supportsBigInt: TARGETS.indexOf(target) >= TARGETS.indexOf("es2020") }).toEqual({ target, supportsBigInt: true });
});

test("lib/import/values.ts type-checks under the generated target", () => {
  const target = generatedTarget();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-regression-bigint-"));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, "lib", "import"), { recursive: true });
  fs.writeFileSync(path.join(dir, "lib", "import", "values.ts"), writeImportValues().toString());
  fs.writeFileSync(path.join(dir, "lib", "import", "metadata.ts"), writeImportMetadata().toString());
  fs.writeFileSync(
    path.join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { target, lib: [target, "dom"], module: "esnext", moduleResolution: "bundler", strict: true, noEmit: true, skipLibCheck: true, types: [], paths: { "@/*": ["./*"] } },
      include: ["lib/import/values.ts"],
    }),
  );

  let output = "";
  try {
    execFileSync(path.join(ROOT, "node_modules", ".bin", "tsc"), ["-p", path.join(dir, "tsconfig.json")], { encoding: "utf-8", stdio: "pipe" });
  } catch (error: any) {
    if (typeof error?.status !== "number") throw error;
    output = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || `tsc exited with code ${error.status}`;
  }
  expect(output).toBe("");
});
