import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../../src/registry/catalog";
import { generateWhiteboard } from "../../src/whiteboard/generate";
import { directoryHandle, type Tree } from "../helpers/fake-directory";
import { hostModule, loadRegistryModule, rechartsHost } from "../helpers/registry-render";
import { writePanelBase } from "../helpers/registry-type-check";

// Regression (PR #46 audit, finding 2): Export to Project accepted any folder named like the
// instance that held something called _components, even a plain file. With two projects that
// both have app/<panel>/whiteboard/, picking the other project wrote the page there while the
// editor reported this project's path.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-whiteboard-identity-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
writePanelBase(dir);
const catalog = loadCatalog();
const instance = generateWhiteboard(dir, "school-admin", catalog);
const other = generateWhiteboard(dir, "other-project", catalog);

const stubs = {
  recharts: rechartsHost,
  "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus"),
  "@/lib/utils": { cn: () => "" },
  "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
  "@/components/ui/skeleton": hostModule("Skeleton"),
  "@/components/ui/tabs": hostModule("Tabs", "TabsContent", "TabsList", "TabsTrigger"),
};
const save = loadRegistryModule(dir, `${instance.folder}/_components/save.ts`, stubs);
// What the editor knows about itself: its folder, its URL, and the identifier generated with it.
const { WHITEBOARD_ID } = loadRegistryModule(dir, `${instance.folder}/_components/instance.ts`, stubs);
const SELF = { folder: instance.folder, route: instance.route, id: WHITEBOARD_ID };

/** An instance folder as the browser sees it, with its generated identifier file. */
function instanceTree(folder: string): Tree {
  return { _components: { "instance.ts": fs.readFileSync(path.join(dir, folder, "_components", "instance.ts"), "utf-8") } };
}

async function saveInto(tree: Tree) {
  return save.saveToProject(SELF, "page-1", "export default 1;\n", { directory: directoryHandle("whiteboard", tree) });
}

test("every generated instance gets its own identifier", () => {
  expect(instance.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  expect(other.id).not.toBe(instance.id);
  expect(WHITEBOARD_ID).toBe(instance.id);
});

test("this instance's folder is accepted", async () => {
  const tree = instanceTree(instance.folder);
  expect(await saveInto(tree)).toMatchObject({ ok: true });
  expect(tree["page-1"]).toEqual({ "page.tsx": "export default 1;\n" });
});

test("another project's Whiteboard folder of the same name is refused, and nothing is written", async () => {
  const tree = instanceTree(other.folder);
  expect(await saveInto(tree)).toMatchObject({ ok: false, reason: "wrong-folder" });
  expect(tree["page-1"]).toBeUndefined();
});

test("malformed folders are refused: _components as a file, or without the identifier", async () => {
  for (const tree of [{ _components: "a file" }, { _components: { "editor.tsx": "…" } }, { _components: { "instance.ts": "export {};\n" } }] as Tree[]) {
    expect(await saveInto(tree)).toMatchObject({ ok: false, reason: "wrong-folder" });
    expect(tree["page-1"]).toBeUndefined();
  }
});
