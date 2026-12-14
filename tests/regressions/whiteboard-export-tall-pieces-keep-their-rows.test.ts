import fs from "fs";
import os from "os";
import path from "path";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

import { loadCatalog } from "../../src/registry/catalog";
import { generateWhiteboard } from "../../src/whiteboard/generate";
import { hostModule, loadRegistryModule, rechartsHost } from "../helpers/registry-render";
import { writePanelBase } from "../helpers/registry-type-check";

// Regression (PR #46 audit, finding 5): pieces taller than 12 rows were exported with
// "lg:row-span-[13]", a class Tailwind 3 compiles to no rule at all, so on the desktop page a
// 13-row chart shrank to a single grid row. The classes are now checked by compiling them with
// the Tailwind version generated panels use.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-whiteboard-tall-pieces-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
writePanelBase(dir);
const instance = generateWhiteboard(dir, "school-admin", loadCatalog());
const stubs = {
  recharts: rechartsHost,
  "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus"),
  "@/lib/utils": { cn: () => "" },
  "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
  "@/components/ui/skeleton": hostModule("Skeleton"),
  "@/components/ui/tabs": hostModule("Tabs", "TabsContent", "TabsList", "TabsTrigger"),
};
const { sectionClasses } = loadRegistryModule(dir, `${instance.folder}/_components/export.ts`, stubs);

/** The desktop declarations Tailwind compiles each of `classes` to; a class with no rule maps to "". */
async function compile(classes: string): Promise<Record<string, string>> {
  const { css } = await postcss([tailwindcss({ content: [{ raw: `<section class="${classes}"></section>` }], corePlugins: { preflight: false } })]).process(
    "@tailwind utilities;",
    { from: undefined },
  );
  const rules = new Map<string, string>();
  for (const match of css.matchAll(/\.((?:\\.|[^\s{,])+)\s*\{([^}]*)\}/g)) {
    rules.set(match[1].replace(/\\(.)/g, "$1"), match[2].trim().replace(/\s+/g, " "));
  }
  return Object.fromEntries(classes.split(" ").map((name) => [name, rules.get(name) ?? ""]));
}

/** The grid lines the lg: classes place a section on, read from the compiled rules. */
function gridArea(compiled: Record<string, string>): Record<string, string> {
  const declarations = Object.entries(compiled)
    .filter(([name]) => name.startsWith("lg:") && name !== "lg:h-auto")
    .flatMap(([, rule]) => rule.split(";").map((part) => part.trim()).filter(Boolean));
  return Object.fromEntries(declarations.map((declaration) => declaration.split(/:\s*/) as [string, string]));
}

test.each([
  [{ column: 0, row: 0, columns: 2, rows: 12 }, { "grid-column-start": "1", "grid-column": "span 2 / span 2", "grid-row-start": "1", "grid-row": "span 12 / span 12" }],
  [{ column: 0, row: 0, columns: 2, rows: 13 }, { "grid-column-start": "1", "grid-column": "span 2 / span 2", "grid-row-start": "1", "grid-row-end": "14" }],
  [{ column: 7, row: 14, columns: 1, rows: 13 }, { "grid-column-start": "8", "grid-column": "span 1 / span 1", "grid-row-start": "15", "grid-row-end": "28" }],
])("every class compiles, and the piece keeps its desktop area: %o", async (placement, area) => {
  const compiled = await compile(sectionClasses(placement));
  for (const [name, rule] of Object.entries(compiled)) expect([name, rule === "" ? "no rule" : "rule"]).toEqual([name, "rule"]);
  expect(gridArea(compiled)).toEqual(area);
});

test("the page grid's classes compile too", async () => {
  const { GRID_CLASSES } = loadRegistryModule(dir, `${instance.folder}/_components/export.ts`, stubs);
  const compiled = await compile(GRID_CLASSES);
  for (const [name, rule] of Object.entries(compiled)) expect([name, rule === "" ? "no rule" : "rule"]).toEqual([name, "rule"]);
  expect(compiled["lg:auto-rows-[96px]"]).toBe("grid-auto-rows: 96px");
});
