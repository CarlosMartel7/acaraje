/**
 * Regression (PR #29 audit): the README must describe the Models diagram as generated panels have
 * it: how to open it (the List / Diagram switch), what its solid and dashed lines and its
 * card-to-card lines mean (in the panel's own words), selection, Fit all, and that dragged
 * positions last only until the diagram is opened again.
 */
import fs from "fs";
import path from "path";

import writeSchemasContent from "../../templates/components/routes/schemas/index";
import writeSchemaDiagramView from "../../templates/components/routes/schemas/diagram";

const readme = fs.readFileSync(path.join(__dirname, "..", "..", "README.md"), "utf-8");
const section = readme.split("### Schema metadata\n")[1]?.split("\n### ")[0] ?? "";
const diagram = String(writeSchemaDiagramView());

test("it explains how to open the diagram, with the switch's own labels", () => {
  const index = String(writeSchemasContent());
  expect(index).toMatch(/\/>List\s*<\/TabsTrigger>/);
  expect(index).toMatch(/\/>Diagram\s*<\/TabsTrigger>/);
  expect(section).toContain("**List** / **Diagram** switch");
  expect(section).toContain("`?view=diagram`");
});

test("it explains the lines with the panel's own labels", () => {
  expect(diagram).toContain('label: "column mapping unavailable"');
  expect(diagram).toMatch(/strokeDasharray="6 4" \/>\s*<\/svg>\s*unverified/);
  for (const text of ["solid line", "dashed line", "column mapping unavailable", "Open in List", "View in Relations"]) {
    expect({ text, documented: section.includes(text) }).toEqual({ text, documented: true });
  }
});

test("it explains selection, Fit all and that dragged positions are temporary", () => {
  expect(diagram).toContain("Fit all");
  for (const text of ["**Fit all**", "dims the rest", "opening the diagram again lays it out afresh"]) {
    expect({ text, documented: section.includes(text) }).toEqual({ text, documented: true });
  }
});
