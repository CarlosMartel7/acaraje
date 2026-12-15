/**
 * The README must describe the Schema Metadata Viewer as generated panels have it: its three pages,
 * the marks they show (the panel's own labels and descriptions), how and when the metadata is
 * refreshed, what a failed refresh does, and what the panel's database role limits.
 */
import fs from "fs";
import path from "path";

import { writeSchemaMetadata } from "../../templates/components/routes/schemas/metadata";
import { writeSidebarComponent as writeSidebar } from "../../templates/components/sidebar";

const readme = fs.readFileSync(path.join(__dirname, "..", "..", "README.md"), "utf-8");
const section = readme.split("### Schema metadata\n")[1]?.split("\n### ")[0] ?? "";

test("the README has a Schema metadata section, linked from the feature list", () => {
  expect(section).not.toBe("");
  expect(readme).toContain("(see [Schema metadata](#schema-metadata))");
  expect(readme).not.toContain("A **schema viewer** (models, fields, enums)");
});

test("it names the pages the sidebar links to", () => {
  const sidebar = String(writeSidebar());
  for (const page of ["Models", "Relations", "Functions & Procedures"]) {
    expect(sidebar).toContain(`label="${page}"`);
    expect(section).toContain(`**${page}**`);
  }
});

test("every mark is documented with the panel's own label and description", () => {
  const panel = String(writeSchemaMetadata());
  const marks = [...panel.matchAll(/\{\s*label: "([^"]+)",\s*tone: "[^"]+",\s*description: "([^"]+)",?\s*\}/g)];
  expect(marks).toHaveLength(5);
  for (const [, label, description] of marks) expect(section).toContain(`| ${label} | ${description} |`);
});

test("it explains the refresh flow and the privilege limits", () => {
  for (const text of [
    "**`acaraje init`** reads the catalog",
    "**`acaraje update-schema`** reads the catalog",
    "the update stops and the previous metadata is kept",
    "connection's search path",
    "its definition is shown only when the role owns it",
    "`SHOW_ROUTINE`",
    "shown to every signed-in user",
  ]) {
    expect({ text, documented: section.includes(text) }).toEqual({ text, documented: true });
  }
});
