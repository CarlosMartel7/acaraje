import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../../src/registry/catalog";
import { generateWhiteboard } from "../../src/whiteboard/generate";
import type { Element } from "../helpers/component-harness";
import { hostModule, loadRegistryModule, mount, reactHooks, rechartsHost, textOf } from "../helpers/registry-render";
import { writePanelBase } from "../helpers/registry-type-check";

// Regression (PR #46 audit, finding 6): the pointer's cell was clamped to the grid, and so was the
// moved piece's position, so releasing a drag beyond the right edge moved a chart from column 3 to
// column 5 instead of leaving it where it was, as an invalid drop should. Pointer positions now
// stay outside the grid until the drop is validated.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-whiteboard-drop-outside-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
writePanelBase(dir);
const instance = generateWhiteboard(dir, "school-admin", loadCatalog());

const stubs = {
  react: reactHooks,
  recharts: rechartsHost,
  "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus"),
  "@/lib/utils": { cn: (...classes: unknown[]) => classes.filter(Boolean).join(" ") },
  "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
  "@/components/ui/skeleton": hostModule("Skeleton"),
  "@/components/ui/button": hostModule("Button"),
  "@/components/ui/input": hostModule("Input"),
  "@/components/ui/select": hostModule("Select", "SelectContent", "SelectItem", "SelectTrigger", "SelectValue"),
  "@/components/ui/tabs": hostModule("Tabs", "TabsContent", "TabsList", "TabsTrigger"),
  "next/navigation": { usePathname: () => "/school-admin/whiteboard" },
};
const label = (text: string) => (element: Element) => element.props["aria-label"] === text;

// A grid 944px wide: 16px padding, 16px gaps, 100px columns, 96px rows. Points may lie outside it.
const GRID_BOX = { left: 0, top: 0, width: 944, height: 2000 };
const pointer = (column: number, row: number) => ({
  clientX: 16 + column * 116 + 50,
  clientY: 16 + row * 112 + 48,
  pointerId: 1,
  preventDefault() {},
  stopPropagation() {},
  currentTarget: { closest: () => ({ getBoundingClientRect: () => GRID_BOX }), setPointerCapture() {} },
});

/** Total Students at columns 1-2, rows 1-2; Students by Subject at 3-6, 1-3; Enrollment Trend at 1-4, 4-6. */
function composed() {
  const { WhiteboardEditor } = loadRegistryModule(dir, `${instance.folder}/_components/editor.tsx`, stubs);
  const view = mount(WhiteboardEditor, {});
  const add = (column: number, row: number, title: string) => {
    view.find(label(`Add a piece at column ${column + 1}, row ${row + 1}`), "cell").props.onClick();
    view
      .find((e) => e.type === "button" && textOf(e.children.find((child) => typeof child !== "string" && child.type === "span")).startsWith(title), title)
      .props.onClick();
  };
  add(0, 0, "Metric card");
  add(2, 0, "Pie chart");
  add(0, 3, "Trend card");
  const handle = (name: string) => view.find(label(name), name);
  return {
    view,
    area: (title: string) => view.find(label(`Edit ${title}`), title).props.style,
    /** Drags `name` from `from` to `to`; returns the ghost's label while over `to`. */
    drag(name: string, from: [number, number], to: [number, number]): string {
      handle(name).props.onPointerDown(pointer(...from));
      handle(name).props.onPointerMove(pointer(...to));
      const ghost = view.find((e) => e.props.role === "status" && e.props["aria-label"] !== undefined, "ghost").props["aria-label"];
      handle(name).props.onPointerUp();
      return ghost;
    },
    alert: () => textOf(view.findAll((e) => e.props.role === "alert")[0]),
  };
}

const PIE = { gridColumn: "3 / span 4", gridRow: "1 / span 3" };
const TREND = { gridColumn: "1 / span 4", gridRow: "4 / span 3" };

test.each([
  ["right", "Move Students by Subject", [3, 1], [9, 1], "Students by Subject", PIE, "Pieces must stay inside the grid's 8 columns."],
  ["left", "Move Enrollment Trend", [0, 3], [-2, 3], "Enrollment Trend", TREND, "Pieces must stay inside the grid's 8 columns."],
  ["top", "Move Enrollment Trend", [0, 3], [0, -2], "Enrollment Trend", TREND, "Pieces can't go above the grid's first row."],
] as const)("moving beyond the %s edge is flagged and leaves the piece in place", (_edge, handle, from, to, title, area, message) => {
  const board = composed();
  expect(board.drag(handle, [...from], [...to])).toBe("Outside the grid");
  expect(board.area(title)).toEqual(area);
  expect(board.alert()).toBe(message);
});

test("moving beyond the bottom edge grows the board, as the grid has no last row", () => {
  const board = composed();
  expect(board.drag("Move Enrollment Trend", [0, 3], [0, 9])).toBe("Drop here");
  expect(board.area("Enrollment Trend")).toEqual({ gridColumn: "1 / span 4", gridRow: "10 / span 3" });
});

test("resizing beyond the right edge is flagged and leaves the piece's size", () => {
  const board = composed();
  expect(board.drag("Resize Students by Subject", [5, 2], [10, 2])).toBe("Outside the grid");
  expect(board.area("Students by Subject")).toEqual(PIE);
  expect(board.alert()).toBe("Pieces must stay inside the grid's 8 columns.");
});

test("resizing beyond the left or top edge is refused by the piece's minimum size", () => {
  for (const to of [[-2, 2], [5, -2]] as [number, number][]) {
    const board = composed();
    expect(board.drag("Resize Students by Subject", [5, 2], to)).not.toBe("Drop here");
    expect(board.area("Students by Subject")).toEqual(PIE);
    expect(board.alert()).toBe("Pie chart can't be smaller than 2 columns by 3 rows.");
  }
});

test("resizing beyond the bottom edge grows the piece", () => {
  const board = composed();
  expect(board.drag("Resize Enrollment Trend", [3, 5], [3, 9])).toBe("Drop here");
  expect(board.area("Enrollment Trend")).toEqual({ gridColumn: "1 / span 4", gridRow: "4 / span 7" });
});
