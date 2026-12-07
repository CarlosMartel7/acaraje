/**
 * Regression (PR #18 audit): the export feature and its server settings were undiscoverable. The
 * export route reads ACARAJE_EXPORT_MAX_ROWS (and now ACARAJE_EXPORT_MAX_BYTES), but neither the
 * README nor an environment example named them. Every ACARAJE_* setting a generated panel reads
 * must be documented in the README and in both .env.example files, and the README must describe
 * Data Export.
 */
import fs from "fs";
import path from "path";

import writeEnvExample from "../../templates/config/.env.example";

const ROOT = path.join(__dirname, "..", "..");

/** Every ACARAJE_* variable the generated panel's templates read from process.env. */
function panelSettings(dir: string, found = new Set<string>()): Set<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) panelSettings(file, found);
    else if (/\.tsx?$/.test(entry.name)) {
      for (const match of fs.readFileSync(file, "utf-8").matchAll(/process\.env\.(ACARAJE_[A-Z0-9_]+)/g)) found.add(match[1]);
    }
  }
  return found;
}

const settings = [...panelSettings(path.join(ROOT, "templates"))].sort();
const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf-8");

test("the templates read the export settings", () => {
  expect(settings).toEqual(expect.arrayContaining(["ACARAJE_EXPORT_MAX_ROWS", "ACARAJE_EXPORT_MAX_BYTES"]));
});

test.each([
  ["README.md", () => readme],
  [".env.example", () => fs.readFileSync(path.join(ROOT, ".env.example"), "utf-8")],
  ["the generated panel's .env.example", () => writeEnvExample().toString()],
])("%s names every ACARAJE_* setting the panel reads", (_name, read) => {
  const text = read();
  expect(settings.filter((setting) => !text.includes(setting))).toEqual([]);
});

test("the README describes Data Export: formats, columns, limits and upgrades", () => {
  const section = readme.split(/^### Data Export$/m)[1]?.split(/^##+ /m)[0] ?? "";
  for (const topic of ["CSV", "JSON", "XLSX", "Visible", "All fields", "ACARAJE_EXPORT_MAX_ROWS", "ACARAJE_EXPORT_MAX_BYTES", "update-schema"]) {
    expect(section).toContain(topic);
  }
});
