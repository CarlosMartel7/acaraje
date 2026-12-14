import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../src/registry/catalog";
import { generateWhiteboard } from "../src/whiteboard/generate";
import type { Element } from "./helpers/component-harness";
import { findAll, hostModule, loadRegistryModule, mount, reactHooks, textOf } from "./helpers/registry-render";
import { writePanelBase } from "./helpers/registry-type-check";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-whiteboard-save-"));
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
  "next/navigation": { usePathname: () => "/school-admin/whiteboard" },
};
const load = (file: string) => loadRegistryModule(dir, `${COMPONENTS}/${file}`, stubs);
const INSTANCE = { folder: "app/school-admin/whiteboard", route: "/school-admin/whiteboard" };

// An in-memory stand-in for the File System Access API's directory handles, failing the way
// browsers do: NotFoundError for a missing entry, TypeMismatchError for the wrong kind.
type Tree = { [name: string]: Tree | string };
const domError = (name: string) => Object.assign(new Error(name), { name });
function directoryHandle(name: string, tree: Tree, options: { denyWrites?: boolean } = {}): any {
  return {
    name,
    async getDirectoryHandle(child: string, { create = false } = {}) {
      if (!(child in tree)) {
        if (!create) throw domError("NotFoundError");
        if (options.denyWrites) throw domError("NotAllowedError");
        tree[child] = {};
      }
      if (typeof tree[child] === "string") throw domError("TypeMismatchError");
      return directoryHandle(child, tree[child] as Tree, options);
    },
    async getFileHandle(child: string, { create = false } = {}) {
      if (!(child in tree) && !create) throw domError("NotFoundError");
      if (typeof tree[child] === "object") throw domError("TypeMismatchError");
      return {
        async createWritable() {
          let content = "";
          return {
            async write(data: string) {
              content += data;
            },
            async close() {
              tree[child] = content;
            },
          };
        },
      };
    },
  };
}
const instanceTree = (): Tree => ({ "_components": { "editor.tsx": "…" }, "page.tsx": "…", "layout.tsx": "…" });

describe("saveToProject", () => {
  const save = load("save.ts");

  test("writes <instance>/<name>/page.tsx in the chosen Whiteboard folder", async () => {
    const tree = instanceTree();
    const outcome = await save.saveToProject(INSTANCE, "page-1", "export default 1;\n", {
      picker: async (options: unknown) => {
        expect(options).toEqual({ id: "acaraje-whiteboard", mode: "readwrite" });
        return directoryHandle("whiteboard", tree);
      },
    });
    expect(outcome).toMatchObject({ ok: true, path: "app/school-admin/whiteboard/page-1/page.tsx", url: "/school-admin/whiteboard/page-1" });
    expect(tree["page-1"]).toEqual({ "page.tsx": "export default 1;\n" });
    // The next suggestion skips the occupied name.
    expect(await save.nextFreeRouteName(outcome.directory)).toBe("page-2");
  });

  test("never writes over an existing page folder, or a file in its way", async () => {
    for (const occupant of [{ "page.tsx": "mine" }, "a file"]) {
      const tree: Tree = { ...instanceTree(), "page-1": occupant };
      const outcome = await save.saveToProject(INSTANCE, "page-1", "new", { directory: directoryHandle("whiteboard", tree) });
      expect(outcome).toEqual({
        ok: false,
        reason: "exists",
        message: "app/school-admin/whiteboard/page-1/page.tsx already exists and was left as it is. Choose another name.",
      });
      expect(tree["page-1"]).toBe(occupant);
    }
  });

  test("refuses a folder that isn't this Whiteboard instance", async () => {
    for (const chosen of [directoryHandle("school-admin", instanceTree()), directoryHandle("whiteboard", { "page.tsx": "…" })]) {
      const outcome = await save.saveToProject(INSTANCE, "page-1", "new", { picker: async () => chosen });
      expect(outcome).toMatchObject({ ok: false, reason: "wrong-folder" });
      expect(outcome.message).toBe('Choose this Whiteboard\'s folder, "app/school-admin/whiteboard", so the page lands at app/school-admin/whiteboard/page-1/page.tsx.');
    }
  });

  test("explains a missing picker, a cancelled one, a declined permission and a bad name", async () => {
    expect(await save.saveToProject(INSTANCE, "page-1", "x", {})).toMatchObject({
      reason: "unsupported",
      message: "This browser can't write to project folders. Use Download TSX and save the file as app/school-admin/whiteboard/page-1/page.tsx.",
    });
    expect(await save.saveToProject(INSTANCE, "page-1", "x", { picker: async () => Promise.reject(domError("AbortError")) })).toMatchObject({
      reason: "cancelled",
    });
    expect(await save.saveToProject(INSTANCE, "page-1", "x", { picker: async () => Promise.reject(domError("SecurityError")) })).toMatchObject({
      reason: "denied",
    });
    const readOnly = directoryHandle("whiteboard", instanceTree(), { denyWrites: true });
    expect(await save.saveToProject(INSTANCE, "page-1", "x", { directory: readOnly })).toMatchObject({ reason: "denied" });
    for (const name of ["Page-1", "page 1", "../page", "page--1", ""]) {
      expect(await save.saveToProject(INSTANCE, name, "x", { directory: directoryHandle("whiteboard", instanceTree()) })).toMatchObject({
        reason: "invalid-name",
      });
    }
  });
});

describe("the Export panel", () => {
  const label = (text: string) => (element: Element) => element.props["aria-label"] === text;
  const restore: (() => void)[] = [];
  afterEach(() => restore.splice(0).forEach((undo) => undo()));
  const setGlobal = (name: string, value: unknown) => {
    const had = name in globalThis;
    const previous = (globalThis as any)[name];
    (globalThis as any)[name] = value;
    restore.push(() => (had ? ((globalThis as any)[name] = previous) : delete (globalThis as any)[name]));
  };

  function editorWithPiece() {
    const { WhiteboardEditor } = load("editor.tsx");
    const view = mount(WhiteboardEditor, {});
    const panel = () => view.find(label("Export"), "export panel");
    const button = (text: string) => findAll(panel(), (e) => e.type === "Button" && textOf(e) === text)[0];
    return { view, panel, button };
  }
  const addMetric = (view: any) => {
    view.find(label("Add a piece at column 1, row 1"), "cell").props.onClick();
    view
      .find(
        (e: Element) => e.type === "button" && textOf(e.children.find((child) => typeof child !== "string" && child.type === "span")).startsWith("Metric card"),
        "metric",
      )
      .props.onClick();
  };

  test("suggests page-1, shows the target path, and waits for a piece", () => {
    const { view, panel, button } = editorWithPiece();
    expect(findAll(panel(), (e) => e.type === "Input")[0].props.value).toBe("page-1");
    expect(textOf(panel())).toContain("app/school-admin/whiteboard/page-1/page.tsx");
    expect(textOf(panel())).toContain("Add a piece to export the layout.");
    expect(button("Download TSX").props.disabled).toBe(true);
    // Without a directory picker (this test has no window), only Download TSX is offered.
    addMetric(view);
    expect(button("Download TSX").props.disabled).toBe(false);
    expect(button("Export to Project").props.disabled).toBe(true);
  });

  test("rejects an invalid page name before exporting", () => {
    const { view, panel, button } = editorWithPiece();
    addMetric(view);
    findAll(panel(), (e) => e.type === "Input")[0].props.onChange({ target: { value: "Enrollment Overview" } });
    expect(textOf(panel())).toContain("Use lowercase letters, digits and single hyphens, like page-1.");
    expect(button("Download TSX").props.disabled).toBe(true);
  });

  test("Export to Project writes the page, reports its URL, and moves on to the next free name", async () => {
    const tree: Tree = { ...instanceTree(), "page-2": { "page.tsx": "mine" } };
    const handle = directoryHandle("whiteboard", tree);
    let picks = 0;
    setGlobal("window", { showDirectoryPicker: async () => (picks++, handle) });
    const { view, panel, button } = editorWithPiece();
    addMetric(view);
    expect(button("Export to Project").props.disabled).toBe(false);

    await button("Export to Project").props.onClick();
    expect(String((tree["page-1"] as Tree)["page.tsx"])).toContain("export default function Page1()");
    expect(textOf(findAll(panel(), (e) => e.props.role === "status")[0])).toBe(
      "Saved app/school-admin/whiteboard/page-1/page.tsx. Open /school-admin/whiteboard/page-1 to see it.",
    );
    expect(findAll(panel(), (e) => e.type === "Input")[0].props.value).toBe("page-3");

    // The chosen folder is remembered; an occupied name is refused without touching it.
    findAll(panel(), (e) => e.type === "Input")[0].props.onChange({ target: { value: "page-2" } });
    await button("Export to Project").props.onClick();
    expect(picks).toBe(1);
    expect(tree["page-2"]).toEqual({ "page.tsx": "mine" });
    expect(textOf(findAll(panel(), (e) => e.props.role === "alert")[0])).toBe(
      "app/school-admin/whiteboard/page-2/page.tsx already exists and was left as it is. Choose another name.",
    );
  });

  test("Download TSX hands over the same page as page.tsx with where to put it", () => {
    const downloads: { name: string; text: Promise<string> }[] = [];
    setGlobal("document", {
      createElement: () => {
        const link: any = { click: () => downloads.push({ name: link.download, text: blobs.get(link.href)!.text() }) };
        return link;
      },
    });
    const blobs = new Map<string, Blob>();
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = (blob: Blob) => {
      blobs.set("blob:1", blob);
      return "blob:1";
    };
    URL.revokeObjectURL = () => {};
    restore.push(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    });

    const { view, panel, button } = editorWithPiece();
    addMetric(view);
    button("Download TSX").props.onClick();
    expect(downloads.map((download) => download.name)).toEqual(["page.tsx"]);
    expect(textOf(findAll(panel(), (e) => e.props.role === "status")[0])).toBe(
      "Downloaded page.tsx. Save it as app/school-admin/whiteboard/page-1/page.tsx to open it at /school-admin/whiteboard/page-1.",
    );
    return downloads[0].text.then((text) => expect(text).toContain('import { MetricCard } from "../_components/cards/metric-card";'));
  });
});
