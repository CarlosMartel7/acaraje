import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../src/registry/catalog";
import { generateWhiteboard } from "../src/whiteboard/generate";
import type { Element } from "./helpers/component-harness";
import { findAll, hostModule, loadRegistryModule, mount, reactHooks, textOf, rechartsHost } from "./helpers/registry-render";
import { writePanelBase } from "./helpers/registry-type-check";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-whiteboard-editor-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
writePanelBase(dir);
generateWhiteboard(dir, "school-admin", loadCatalog());
const COMPONENTS = "app/school-admin/whiteboard/_components";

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

const load = (file: string) => loadRegistryModule(dir, `${COMPONENTS}/${file}`, stubs);
const label = (text: string) => (element: Element) => element.props["aria-label"] === text;
const cellButton = (column: number, row: number) => label(`Add a piece at column ${column + 1}, row ${row + 1}`);
const byType = (type: string) => (element: Element) => element.type === type;

function editor() {
  const { WhiteboardEditor } = load("editor.tsx");
  const view = mount(WhiteboardEditor, {});
  const grid = () => view.find(label("Whiteboard grid"), "grid");
  const pickerItem = (title: string) => view.find(label("Add " + title), title);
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
  const sidebar = view.find(label("Whiteboard sidebar"), "sidebar");
  expect(sidebar.props.className).toContain("overflow-y-auto");
  expect(sidebar.props.className).toContain("overscroll-contain");
  const picker = view.find(label("Add a piece"), "picker");
  // The picker's own tabs (a Tabbed Overview preview inside it has tabs of its own).
  const families = findAll(picker, byType("TabsList"))[0];
  expect(findAll(families, byType("TabsTrigger")).map((tab) => textOf(tab))).toEqual(["Charts", "Cards", "Blocks"]);
  const tab = (value: string) => findAll(picker, (e) => e.type === "TabsContent" && e.props.value === value)[0];
  expect(textOf(tab("charts"))).toContain("Line chart3 variants");
  expect(textOf(tab("charts"))).toContain("Pie chart2 variants");
  expect(textOf(tab("cards"))).toContain("Metric card");
  const minimum = (family: string, title: string) => {
    const item = findAll(tab(family), (e) => e.type === "div" && textOf(e).startsWith(title))[0];
    return textOf(item.children[item.children.length - 1]);
  };
  expect(minimum("charts", "Pie chart")).toBe("Minimum: 2 columns × 3 rows");
  expect(minimum("cards", "Trend card")).toBe("Minimum: 1 column × 2 rows");
  expect(minimum("cards", "Metric card")).toBe("Minimum: 1 column × 1 row");
  expect(minimum("blocks", "Chart and breakdown")).toBe("Minimum: 4 columns × 5 rows");
  for (const block of ["Metrics and trend3 variants", "Chart and breakdown4 variants", "Chart and activity3 variants", "Chart and table3 variants", "Tabbed overview1 variant", "Summary report6 variants", "Performance overview5 variants"]) {
    expect(textOf(tab("blocks"))).toContain(block);
  }
  // The previews are the catalog components themselves, rendered with sample data.
  expect(findAll(tab("charts"), byType("Pie"))).toHaveLength(1);
  expect(textOf(tab("cards"))).toContain("Total Students1,284");
});

test("previews variants inline, inserts the chosen variant and still allows changes in the inspector", () => {
  const { view, grid, placed } = editor();
  view.find(cellButton(0, 0), "cell").props.onClick();
  const toggle = () => view.find(label("Pie chart variants"), "variants");
  expect(toggle().props["aria-expanded"]).toBe(false);
  toggle().props.onClick();
  expect(toggle().props["aria-expanded"]).toBe(true);
  const previews = view.find((e) => e.props.id === toggle().props["aria-controls"], "previews");
  expect(findAll(previews, byType("Pie")).map((pie) => pie.props.innerRadius)).toEqual([0, "62%"]);
  expect(placed()).toHaveLength(0);
  toggle().props.onClick();
  expect(view.findAll(label("Add Pie chart — Donut"))).toHaveLength(0);
  toggle().props.onClick();
  view.find(label("Add Pie chart — Donut"), "donut").props.onClick();
  expect(placed()).toHaveLength(1);
  expect(findAll(grid(), byType("Pie"))[0].props.innerRadius).toBe("62%");
  const select = view.find(byType("Select"), "variant");
  expect(select.props.value).toBe("donut");
  select.props.onValueChange("pie");
  expect(findAll(grid(), byType("Pie"))[0].props.innerRadius).toBe(0);
});

test("variant previews and insertion use their own defaults without overwriting edited fields", () => {
  const { view, grid } = editor();
  view.find(cellButton(0, 0)).props.onClick();
  view.find(label("Trend card variants")).props.onClick();
  expect(textOf(view.find(label("Add a piece")))).toContain("Course Ratings");
  view.find(label("Add Trend card — Rating comparison")).props.onClick();
  expect(textOf(grid())).toContain("Course Ratings");
  const field = (name: string) => view.find(e => e.props.id === "whiteboard-piece-1-" + name);
  field("title").props.onChange({ target: { value: "My custom title" } });
  view.find(byType("Select")).props.onValueChange("total-and-line");
  expect(field("title").props.value).toBe("My custom title");
  expect(field("description").props.value).toBe("Total enrollment over recent periods");
});

test("composes the school pieces, edits their text, variant and note, and keeps notes off the preview", () => {
  const { view, grid, add, placed } = editor();
  add(1, 1, "Metric card");
  add(3, 1, "Pie chart");
  add(1, 4, "Trend card");
  expect(placed().map((piece) => [piece.props["aria-label"], piece.props.style])).toEqual([
    ["Edit Total Students", { gridColumn: "2 / span 2", gridRow: "2 / span 1" }],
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

test("compact cards fit the last column and the maximized page keeps their positions", () => {
  const { view, add, placed } = editor();
  add(7, 0, "Metric card");
  add(7, 1, "Trend card");
  placed()[1].props.onKeyDown({ key: "ArrowUp", shiftKey: true, preventDefault() {} });
  const maximize = view.find((e) => e.type === "button" && textOf(e) === "Maximize", "maximize");
  maximize.props.onClick();
  const page = view.find(label("Dashboard layout"), "page");
  expect(findAll(page, byType("section")).map((e) => e.props.style)).toEqual([
    { gridColumn: "8 / span 1", gridRow: "1 / span 1", height: 96 },
    { gridColumn: "8 / span 1", gridRow: "2 / span 2", height: 208 },
  ]);
  expect(findAll(page, byType("Line"))).toHaveLength(1);
  expect(findAll(page, byType("XAxis"))).toHaveLength(0);
  expect(findAll(page, byType("button"))).toHaveLength(0);
  view.find(label("Dashboard preview"), "dialog").props.onClose();
  expect(view.findAll(label("Dashboard layout"))).toHaveLength(0);
  expect(placed()).toHaveLength(2);
});

test("Tapered funnel fits two columns while Stages still needs three", () => {
  const { view, placed } = editor();
  view.find(cellButton(6, 0)).props.onClick();
  view.find(label("Funnel chart variants")).props.onClick();
  const previews = view.find(e => e.props.id === "whiteboard-variants-funnel-chart");
  expect(textOf(previews)).toContain("Minimum: 2 columns × 3 rows");
  view.find(label("Add Funnel chart — Stages")).props.onClick();
  expect(placed()).toHaveLength(0);
  view.find(label("Add Funnel chart — Tapered funnel")).props.onClick();
  expect(placed()[0].props.style).toEqual({ gridColumn: "7 / span 2", gridRow: "1 / span 3" });
  expect(view.find(e => e.type === "SelectItem" && e.props.value === "stages").props.disabled).toBe(true);
  for (const key of ["ArrowLeft", "ArrowUp"]) {
    placed()[0].props.onKeyDown({ key, shiftKey: true, preventDefault() {} });
    expect(placed()[0].props.style).toEqual({ gridColumn: "7 / span 2", gridRow: "1 / span 3" });
  }
});

test("rejects a piece that has no room, keeping the board as it was", () => {
  const { view, add, placed } = editor();
  add(3, 0, "Pie chart");
  add(7, 0, "Pie chart");
  expect(view.find((e) => e.props.role === "alert", "alert").children.join("")).toBe(
    "Pie chart needs at least 2 columns by 3 rows of free space from this cell.",
  );
  expect(placed()).toHaveLength(1);
});

test("Delete removes only the selected piece and respects editing and mobile preview", () => {
  const browser = new EventTarget();
  class Target {
    constructor(public tag: string, public isContentEditable = false) {}
    closest(selector: string) { return selector.split(", ").includes(this.tag); }
  }
  const globals = globalThis as any;
  const previous = { window: globals.window, HTMLElement: globals.HTMLElement };
  Object.assign(globals, { window: browser, HTMLElement: Target });
  try {
    const { view, add, placed } = editor();
    const press = (target = new Target("div"), key = "Delete") => {
      const event = Object.assign(new Event("keydown", { cancelable: true }), { key });
      Object.defineProperty(event, "target", { value: target });
      browser.dispatchEvent(event);
      return event.defaultPrevented;
    };
    add(0, 0, "Metric card");
    add(3, 0, "Pie chart");
    placed()[0].props.onClick();
    for (const tag of ["input", "textarea", "select"]) expect(press(new Target(tag))).toBe(false);
    expect(press(new Target("div", true))).toBe(false);
    expect(press(undefined, "Backspace")).toBe(false);
    view.find((e) => e.type === "button" && textOf(e) === "mobile", "Mobile").props.onClick();
    expect(press()).toBe(false);
    view.find((e) => e.type === "button" && textOf(e) === "desktop", "Desktop").props.onClick();
    expect(placed()).toHaveLength(2);
    expect(press()).toBe(true);
    expect(placed().map((piece) => piece.props["aria-label"])).toEqual(["Edit Students by Subject"]);
    expect(press()).toBe(false);
  } finally {
    Object.assign(globals, previous);
  }
});

test("removes a piece, freeing its cells", () => {
  const { view, grid, add, placed } = editor();
  add(0, 0, "Metric card");
  view.find((e) => e.type === "Button" && textOf(e) === "Remove piece", "remove").props.onClick();
  expect(placed()).toHaveLength(0);
  expect(findAll(grid(), byType("button"))).toHaveLength(8 * 6);
});

describe("the eight-column layout", () => {
  // A grid 944px wide: 16px padding, 16px gaps, 100px columns, 96px rows.
  const GRID_BOX = { left: 0, top: 0, width: 944, height: 2000 };
  const centerOf = (column: number, row: number) => ({ clientX: 16 + column * 116 + 50, clientY: 16 + row * 112 + 48 });
  const pointer = (column: number, row: number) => ({
    ...centerOf(column, row),
    pointerId: 1,
    preventDefault() {},
    stopPropagation() {},
    currentTarget: { closest: () => ({ getBoundingClientRect: () => GRID_BOX }), setPointerCapture() {} },
  });

  function composed() {
    const view = editor();
    view.add(0, 0, "Metric card"); // columns 1-2, row 1
    view.add(2, 0, "Pie chart"); // columns 3-6, rows 1-3
    view.add(0, 3, "Trend card"); // columns 1-4, rows 4-6
    return view;
  }
  const areaOf = (view: ReturnType<typeof editor>, title: string) => view.view.find(label(`Edit ${title}`), title).props.style;
  const handle = (view: ReturnType<typeof editor>, name: string) => view.view.find(label(name), name);
  const alert = (view: ReturnType<typeof editor>) => textOf(view.view.findAll((e) => e.props.role === "alert")[0]);

  test("cellFromPoint snaps a point to the cell under it, outside the grid too", () => {
    const { cellFromPoint } = load("geometry.ts");
    expect(cellFromPoint(GRID_BOX, centerOf(3, 2).clientX, centerOf(3, 2).clientY)).toEqual({ column: 3, row: 2 });
    expect(cellFromPoint(GRID_BOX, -50, -50)).toEqual({ column: -1, row: -1 });
    expect(cellFromPoint(GRID_BOX, 5000, 300)).toEqual({ column: 43, row: 2 });
  });

  test("dragging a piece shows where it would land and moves it on release", () => {
    const view = composed();
    // Handlers are read again after each event, as React re-renders between them.
    const move = () => handle(view, "Move Students by Subject");
    move().props.onPointerDown(pointer(3, 1));
    move().props.onPointerMove(pointer(5, 4));
    expect(view.view.find((e) => e.props.role === "status" && e.props["aria-label"] === "Drop here", "ghost").props.style).toEqual({
      gridColumn: "5 / span 4",
      gridRow: "4 / span 3",
    });
    move().props.onPointerUp();
    expect(areaOf(view, "Students by Subject")).toEqual({ gridColumn: "5 / span 4", gridRow: "4 / span 3" });
  });

  test("a drop over another piece is flagged while dragging and rolled back on release", () => {
    const view = composed();
    handle(view, "Move Enrollment Trend").props.onPointerDown(pointer(0, 3));
    handle(view, "Move Enrollment Trend").props.onPointerMove(pointer(1, 1));
    expect(view.view.findAll(label("Overlaps another piece"))).toHaveLength(1);
    handle(view, "Move Enrollment Trend").props.onPointerUp();
    expect(areaOf(view, "Enrollment Trend")).toEqual({ gridColumn: "1 / span 4", gridRow: "4 / span 3" });
    expect(alert(view)).toBe("That space is taken by another piece, so it went back to where it was.");
  });

  test("resizing snaps to cells and respects the piece's minimum size", () => {
    const view = composed();
    const resize = () => handle(view, "Resize Students by Subject");
    resize().props.onPointerDown(pointer(5, 2));
    resize().props.onPointerMove(pointer(7, 2));
    resize().props.onPointerUp();
    expect(areaOf(view, "Students by Subject")).toEqual({ gridColumn: "3 / span 6", gridRow: "1 / span 3" });

    resize().props.onPointerDown(pointer(7, 2));
    resize().props.onPointerMove(pointer(2, 4));
    expect(view.view.findAll(label("Overlaps another piece"))).toHaveLength(1);
    resize().props.onPointerUp();
    expect(alert(view)).toBe("Pie chart can't be smaller than 2 columns by 3 rows.");
    expect(areaOf(view, "Students by Subject")).toEqual({ gridColumn: "3 / span 6", gridRow: "1 / span 3" });
  });

  test("cancelling a drag leaves the piece where it was", () => {
    const view = composed();
    handle(view, "Move Total Students").props.onPointerDown(pointer(0, 0));
    handle(view, "Move Total Students").props.onPointerMove(pointer(6, 5));
    handle(view, "Move Total Students").props.onPointerCancel();
    expect(areaOf(view, "Total Students")).toEqual({ gridColumn: "1 / span 2", gridRow: "1 / span 1" });
    expect(view.view.findAll(label("Drop here"))).toHaveLength(0);
  });

  test("arrow keys move a focused piece and Shift+arrows resize it, refusing collisions", () => {
    const view = composed();
    const key = (title: string, keyName: string, shiftKey = false) =>
      view.view.find(label(`Edit ${title}`), title).props.onKeyDown({ key: keyName, shiftKey, preventDefault() {} });

    key("Enrollment Trend", "ArrowDown");
    expect(areaOf(view, "Enrollment Trend")).toEqual({ gridColumn: "1 / span 4", gridRow: "5 / span 3" });
    key("Enrollment Trend", "ArrowRight", true);
    expect(areaOf(view, "Enrollment Trend")).toEqual({ gridColumn: "1 / span 5", gridRow: "5 / span 3" });
    key("Total Students", "ArrowRight");
    expect(alert(view)).toBe("That space is taken by another piece, so it went back to where it was.");
    expect(areaOf(view, "Total Students")).toEqual({ gridColumn: "1 / span 2", gridRow: "1 / span 1" });
    key("Total Students", "ArrowLeft");
    expect(alert(view)).toBe("Pieces must stay inside the grid's 8 columns.");
  });

  test("Mobile stacks the same layout top to bottom, then left to right, at desktop heights", () => {
    const view = editor();
    view.add(4, 0, "Metric card");
    view.add(0, 0, "Pie chart");
    view.add(0, 3, "Trend card");
    view.add(6, 0, "Metric card");
    view.view.find((e) => e.type === "button" && textOf(e) === "mobile", "Mobile").props.onClick();

    const preview = view.view.find(label("Mobile preview"), "mobile preview");
    const stacked = findAll(preview, (e) => e.props.style?.height !== undefined);
    expect(stacked.map((e) => e.props.style.height)).toEqual([320, 96, 96, 320]);
    expect(stacked.map((e) => textOf(e).slice(0, 19))).toEqual([
      "Students by Subject",
      "Total Students1,284",
      "Total Students1,284",
      "Enrollment TrendTot",
    ]);
    // There is one layout: going back to Desktop shows it unchanged.
    view.view.find((e) => e.type === "button" && textOf(e) === "desktop", "Desktop").props.onClick();
    expect(areaOf(view, "Students by Subject")).toEqual({ gridColumn: "1 / span 4", gridRow: "1 / span 3" });
  });

  test("card bodies scroll content taller than the piece instead of overflowing it", () => {
    const { PieChartCard } = load("charts/pie-chart.tsx");
    const { render: renderOnce } = require("./helpers/registry-render");
    const data = Array.from({ length: 30 }, (_, i) => ({ label: `Entry ${i + 1}`, value: i + 1 }));
    const tree = renderOnce(PieChartCard, { title: "Long legend", data });
    expect(findAll(tree, byType("CardContent"))[0].props.className).toContain("overflow-y-auto");
    expect(findAll(tree, byType("li"))).toHaveLength(30);
  });
});

test("Activity Feed and Student Profile: added, resized, exported, scrolled when long and stacked in order on Mobile", () => {
  const view = editor();
  view.add(0, 0, "Activity feed");
  view.add(3, 0, "Profile card");
  const area = (title: string) => view.view.find(label(`Edit ${title}`), title).props.style;
  expect(area("Recent Activity")).toEqual({ gridColumn: "1 / span 3", gridRow: "1 / span 3" });
  expect(area("Student Profile")).toEqual({ gridColumn: "4 / span 3", gridRow: "1 / span 3" });

  // Resize the feed one row taller and the profile one column wider, from the keyboard.
  view.view.find(label("Edit Recent Activity"), "feed").props.onKeyDown({ key: "ArrowDown", shiftKey: true, preventDefault() {} });
  view.view.find(label("Edit Student Profile"), "profile").props.onKeyDown({ key: "ArrowRight", shiftKey: true, preventDefault() {} });
  expect(area("Recent Activity")).toEqual({ gridColumn: "1 / span 3", gridRow: "1 / span 4" });
  expect(area("Student Profile")).toEqual({ gridColumn: "4 / span 4", gridRow: "1 / span 3" });

  // The feed's body scrolls inside its fixed desktop area.
  const feed = view.view.find(label("Edit Recent Activity"), "feed");
  expect(feed.props.className).toContain("overflow-hidden");
  expect(findAll(feed, byType("CardContent"))[0].props.className).toContain("overflow-y-auto");

  // The export carries both, at their sizes.
  const { exportPage } = load("export.ts");
  const source: string = exportPage(
    {
      placements: [
        { key: "a", pieceId: "activity-feed", variantId: "compact-list", column: 0, row: 0, columns: 3, rows: 4, fields: { title: "Recent Activity" }, note: "" },
        { key: "b", pieceId: "profile-card", variantId: "stats-and-details", column: 3, row: 0, columns: 4, rows: 3, fields: { title: "Student Profile", name: "Entry 1" }, note: "" },
      ],
    },
    { routeName: "page-1", whiteboardRoute: "/school-admin/whiteboard" },
  );
  expect(source).toContain('import { ActivityFeedCard } from "../_components/cards/activity-feed";');
  expect(source).toContain('import { ProfileCard } from "../_components/cards/profile-card";');
  expect(source).toContain("h-[432px] min-h-0 overflow-hidden lg:col-start-1 lg:col-span-3 lg:row-start-1 lg:row-span-4");

  // Mobile: the feed (top-left) comes first, at its desktop height.
  view.view.find((e) => e.type === "button" && textOf(e) === "mobile", "Mobile").props.onClick();
  const stacked = findAll(view.view.find(label("Mobile preview"), "mobile"), (e) => e.props.style?.height !== undefined);
  expect(stacked.map((e) => [textOf(e).slice(0, 15), e.props.style.height])).toEqual([
    ["Recent Activity", 432],
    ["Student Profile", 320],
  ]);
});
