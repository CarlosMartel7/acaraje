import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../../src/registry/catalog";
import { generateWhiteboard } from "../../src/whiteboard/generate";
import { directoryHandle, type Tree } from "../helpers/fake-directory";
import { hostModule, loadRegistryModule, rechartsHost } from "../helpers/registry-render";
import { writePanelBase } from "../helpers/registry-type-check";

// Regression (PR #46 audit, finding 1): two exports to the same unused page name both checked that
// the folder was free before either created it, so both reported success and the second page
// silently replaced the first.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-whiteboard-concurrent-save-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
writePanelBase(dir);
const instance = generateWhiteboard(dir, "school-admin", loadCatalog());
const INSTANCE = { folder: instance.folder, route: instance.route, id: instance.id };
// save.ts imports the exporter, which reads the piece list and so every preview component.
const stubs = {
  recharts: rechartsHost,
  "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus"),
  "@/lib/utils": { cn: () => "" },
  "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
  "@/components/ui/skeleton": hostModule("Skeleton"),
  "@/components/ui/tabs": hostModule("Tabs", "TabsContent", "TabsList", "TabsTrigger"),
};
// Each load is a separate module instance, like the editor open in two browser tabs.
const loadSave = () => loadRegistryModule(dir, `${instance.folder}/_components/save.ts`, stubs);
const instanceTree = (): Tree => ({ _components: { "instance.ts": fs.readFileSync(path.join(dir, instance.folder, "_components/instance.ts"), "utf-8") } });

// The Web Locks API (navigator.locks): one holder per name at a time, across every tab of the origin.
function webLocks() {
  const queues = new Map<string, Promise<unknown>>();
  return {
    request(name: string, callback: () => Promise<unknown>) {
      const run = (queues.get(name) ?? Promise.resolve()).then(() => callback());
      queues.set(name, run.catch(() => undefined));
      return run;
    },
  };
}

afterEach(() => {
  delete (globalThis as { navigator?: unknown }).navigator;
});

async function saveTwice(saveA: any, saveB: any) {
  const tree = instanceTree();
  const outcomes = await Promise.all([
    saveA.saveToProject(INSTANCE, "page-1", "first", { directory: directoryHandle("whiteboard", tree) }),
    saveB.saveToProject(INSTANCE, "page-1", "second", { directory: directoryHandle("whiteboard", tree) }),
  ]);
  return { tree, outcomes };
}

test("two simultaneous saves in one tab: the first is written, the second is refused", async () => {
  const save = loadSave();
  const { tree, outcomes } = await saveTwice(save, save);
  expect(outcomes.map((outcome: any) => (outcome.ok ? "saved" : outcome.reason))).toEqual(["saved", "exists"]);
  expect(tree["page-1"]).toEqual({ "page.tsx": "first" });
});

test("two simultaneous saves from two tabs are serialized through navigator.locks", async () => {
  Object.defineProperty(globalThis, "navigator", { value: { locks: webLocks() }, configurable: true, writable: true });
  const { tree, outcomes } = await saveTwice(loadSave(), loadSave());
  expect(outcomes.map((outcome: any) => (outcome.ok ? "saved" : outcome.reason))).toEqual(["saved", "exists"]);
  expect(tree["page-1"]).toEqual({ "page.tsx": "first" });
});

test("a page folder that something else filled after it was created is left alone", async () => {
  const save = loadSave();
  const tree = instanceTree();
  const handle = directoryHandle("whiteboard", tree);
  // Another writer (another origin, the editor, a terminal) fills the folder as it is created.
  const getDirectoryHandle = handle.getDirectoryHandle;
  handle.getDirectoryHandle = async (name: string, options?: { create?: boolean }) => {
    const folder = await getDirectoryHandle(name, options);
    if (options?.create) (tree[name] as Tree)["page.tsx"] = "written elsewhere";
    return folder;
  };
  const outcome = await save.saveToProject(INSTANCE, "page-1", "mine", { directory: handle });
  expect(outcome).toMatchObject({ ok: false, reason: "exists" });
  expect(tree["page-1"]).toEqual({ "page.tsx": "written elsewhere" });
});
