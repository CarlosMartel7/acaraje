import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../src/registry/catalog";
import { generateWhiteboard } from "../src/whiteboard/generate";
import type { Element } from "./helpers/component-harness";
import { findAll, hostModule, loadRegistryModule, mount, reactHooks, textOf } from "./helpers/registry-render";
import { writePanelBase } from "./helpers/registry-type-check";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-whiteboard-editor-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
writePanelBase(dir);
generateWhiteboard(dir, "school-admin", loadCatalog());
const COMPONENTS = "app/school-admin/whiteboard/_components";

const stubs = {
  react: reactHooks,
  recharts: hostModule("Cell", "Pie", "PieChart", "LineChart", "Line", "XAxis", "YAxis", "CartesianGrid", "Tooltip", "Legend", "ResponsiveContainer"),
  "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus"),
  "@/lib/utils": { cn: (...classes: unknown[]) => classes.filter(Boolean).join(" ") },
  "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
  "@/components/ui/skeleton": hostModule("Skeleton"),
  "@/components/ui/button": hostModule("Button"),
  "@/components/ui/input": hostModule("Input"),
  "@/components/ui/select": hostModule("Select", "SelectContent", "SelectItem", "SelectTrigger", "SelectValue"),
  "@/components/ui/tabs": hostModule("Tabs", "TabsContent", "TabsList", "TabsTrigger"),
};

const load = (file: string) => loadRegistryModule(dir, `${COMPONENTS}/${file}`, stubs);
const label = (text: string) => (element: Element) => element.props["aria-label"] === text;
const cellButton = (column: number, row: number) => label(`Add a piece at column ${column + 1}, row ${row + 1}`);
const byType = (type: string) => (element: Element) => element.type === type;

function editor() {
  const { WhiteboardEditor } = load("editor.tsx");
  const view = mount(WhiteboardEditor, {});
  const grid = () => view.find(label("Whiteboard grid"), "grid");
  const pickerItem = (title: string) =>
    view.find((e) => e.type === "button" && textOf(e.children.find((child) => typeof child !== "string" && child.type === "span")).startsWith(title), title);
  const add = (column: number, row: number, title: string) => {
    view.find(cellButton(column, row), "cell").props.onClick();
    pickerItem(title).props.onClick();
  };
  const placed = () => findAll(grid(), (e) => e.props.role === "button");
  return { view, grid, add, placed, pickerItem };
}

test("starts empty with clickable cells on an eight-column grid", () => {
  const { view, grid } = editor();
  expect(view.text()).toContain("Click an empty cell to add the first piece.");
  expect(findAll(grid(), byType("button"))).toHaveLength(8 * 6);
});

test("an empty cell opens the Charts, Cards and Blocks picker, previewing the real components", () => {
  const { view } = editor();
  view.find(cellButton(1, 1), "cell").props.onClick();
  const picker = view.find(label("Add a piece"), "picker");
  expect(findAll(picker, byType("TabsTrigger")).map((tab) => textOf(tab))).toEqual(["Charts", "Cards", "Blocks"]);
  const tab = (value: string) => findAll(picker, (e) => e.type === "TabsContent" && e.props.value === value)[0];
  expect(textOf(tab("charts"))).toContain("Line chart1 variant");
  expect(textOf(tab("charts"))).toContain("Pie chart2 variants");
  expect(textOf(tab("cards"))).toContain("Metric card");
  expect(textOf(tab("blocks"))).toBe("No blocks in this catalog version yet.");
  // The previews are the catalog components themselves, rendered with sample data.
  expect(findAll(tab("charts"), byType("Pie"))).toHaveLength(1);
  expect(textOf(tab("cards"))).toContain("Total Students1,284");
});

test("composes the school pieces, edits their text, variant and note, and keeps notes off the preview", () => {
  const { view, grid, add, placed } = editor();
  add(1, 1, "Metric card");
  add(3, 1, "Pie chart");
  add(1, 4, "Trend card");
  expect(placed().map((piece) => [piece.props["aria-label"], piece.props.style])).toEqual([
    ["Edit Total Students", { gridColumn: "2 / span 2", gridRow: "2 / span 2" }],
    ["Edit Students by Subject", { gridColumn: "4 / span 4", gridRow: "2 / span 3" }],
    ["Edit Enrollment Trend", { gridColumn: "2 / span 4", gridRow: "5 / span 3" }],
  ]);
  // Each placed piece previews its actual component.
  expect(findAll(grid(), byType("CardTitle")).map((title) => textOf(title))).toEqual(["Students by Subject", "Enrollment Trend"]);
  expect(findAll(grid(), byType("Pie"))).toHaveLength(1);
  expect(findAll(grid(), byType("Line"))).toHaveLength(1);

  // The last placed piece is selected: edit the pie instead.
  placed()[1].props.onClick();
  const inspector = () => view.find(label("Edit Pie chart"), "inspector");
  const field = (id: string) => view.find((e) => e.props.id === `whiteboard-piece-2-${id}`, id);
  field("title").props.onChange({ target: { value: 'Students "by" <Subject>' } });
  field("note").props.onChange({ target: { value: "Count distinct students per subject for the last semester." } });
  findAll(inspector(), byType("Select"))[0].props.onValueChange("donut");

  expect(findAll(grid(), byType("CardTitle")).map((title) => textOf(title))).toContain('Students "by" <Subject>');
  expect(findAll(grid(), byType("Pie"))[0].props.innerRadius).toBe("62%");
  expect(textOf(grid())).not.toContain("Count distinct students");
  expect(field("note").props.value).toBe("Count distinct students per subject for the last semester.");
  expect(textOf(inspector())).toContain("npx acaraje component add pie-chart");
});

test("rejects a piece that has no room, keeping the board as it was", () => {
  const { view, add, placed } = editor();
  add(3, 0, "Pie chart");
  add(7, 0, "Trend card");
  expect(view.find((e) => e.props.role === "alert", "alert").children.join("")).toBe(
    "Trend card needs at least 3 columns by 3 rows of free space from this cell.",
  );
  expect(placed()).toHaveLength(1);
});

test("removes a piece, freeing its cells", () => {
  const { view, grid, add, placed } = editor();
  add(0, 0, "Metric card");
  view.find((e) => e.type === "Button" && textOf(e) === "Remove piece", "remove").props.onClick();
  expect(placed()).toHaveLength(0);
  expect(findAll(grid(), byType("button"))).toHaveLength(8 * 6);
});
