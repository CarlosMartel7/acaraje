import { transformSync } from "@swc/core";
import { generateComponents } from "../src/steps/generate-components";
import { generateFrontEnd } from "../src/steps/generate-front-end";
import { generateQuery } from "../src/steps/generate-query";
import { cleanupProjects, generatedProject, read } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";

afterAll(cleanupProjects);

function generated(api: "rest" | "trpc") {
  const dir = generatedProject({ orm: "pure-sql", api });
  generateComponents("School Admin", api, dir);
  generateFrontEnd("School Admin", dir);
  generateQuery(api, dir);
  return dir;
}

const node = (id: string, column?: string) => ({ id, column, title: "Subject " + id, fields: [] });
const edge = (source: string, target: string) => ({ source, target, relation: 0, incomingLabel: "Unlocks", outgoingLabel: "Needs" });

test("Dial clips curves at both circle rims and aims at the target center", () => {
  const { dialEdgePath } = loadGeneratedModule(generated("rest"), "lib/graph/dial.ts");
  const a = { x: 12, y: 31 };
  for (const b of [{ x: -90, y: 31 }, { x: 12, y: -105 }, { x: 86, y: 130 }]) {
    const [, x, y, , cx, cy, u, v] = dialEdgePath(a, b, false, true).split(" ").map(Number);
    expect(Math.hypot(x-a.x, y-a.y)).toBeCloseTo(9);
    expect(Math.hypot(u-b.x, v-b.y)).toBeCloseTo(13);
    expect((u-cx)*(b.y-v) - (v-cy)*(b.x-u)).toBeCloseTo(0);
    expect((u-cx)*(b.x-u) + (v-cy)*(b.y-v)).toBeGreaterThan(0);
  }
  expect(dialEdgePath(a, a, true, true)).not.toMatch(/NaN|Infinity/);
});

test("Dial keeps configured colors and puts missing values last", () => {
  const dir = generated("rest");
  const { dialLayout } = loadGeneratedModule(dir, "lib/graph/dial.ts");
  const nodes = [
    node("a"),
    { ...node("b"), sectorKey: "b", category: "Z", level: "2" },
    { ...node("c"), sectorKey: "c", category: "A", level: "1" },
  ];
  const layout = dialLayout(nodes, [{ value: "Z", color: "#123abc" }]);
  expect(layout.sectors.map((s: { label: string }) => s.label)).toEqual(["Z", "A", "Unclassified"]);
  expect(layout.positions.get("b").color).toBe("#123abc");
  expect(layout.rings.at(-1)).toEqual({ label: "No level", radius: 1 });
  const point = layout.positions.get("a");
  expect(Math.hypot(point.x, point.y)).toBeCloseTo(1);
  expect(dialLayout([nodes[2]], []).positions.get("c").color).toEqual(layout.positions.get("c").color);
  const sameLabel = dialLayout([nodes[1], { ...nodes[1], id: "d", sectorKey: "d" }], []);
  expect(sameLabel.sectors.map((sector: { value: string }) => sector.value)).toEqual(["b", "d"]);
  expect(sameLabel.sectors.map((sector: { label: string }) => sector.label)).toEqual(["Z · #b", "Z · #d"]);
});

test("groups records into numeric columns and stacks records in the same column", () => {
  const dir = generated("rest");
  const { graphLayout } = loadGeneratedModule(dir, "lib/graph/layout.ts");
  const { headings, positions } = graphLayout([node("a", "10"), node("b", "2"), node("c", "2")], [], true);
  expect(headings.map((heading: { label: string }) => heading.label)).toEqual(["2", "10"]);
  expect(positions.get("a").x).toBeGreaterThan(positions.get("b").x);
  expect(positions.get("b").x).toBe(positions.get("c").x);
  expect(positions.get("b").y).toBeLessThan(positions.get("c").y);
});

test("lays out links left to right with Dagre and allocates positions for cycles and isolated records", () => {
  const dir = generated("rest");
  const { graphLayout } = loadGeneratedModule(dir, "lib/graph/layout.ts");
  const { positions } = graphLayout([node("a"), node("b"), node("c"), node("d")], [edge("a", "b"), edge("b", "c")], false);
  expect(positions.get("a").x).toBeLessThan(positions.get("b").x);
  expect(positions.get("b").x).toBeLessThan(positions.get("c").x);
  const cycle = graphLayout([node("a"), node("b"), node("c")], [edge("a", "b"), edge("b", "a"), edge("c", "c")], false);
  expect(cycle.positions.size).toBe(3);
  expect([...cycle.positions.values()].every(({ x, y }: { x: number; y: number }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
});

test.each(["rest", "trpc"] as const)("%s emits a sidebar entry, graph and group controls, and an editable canvas", (api) => {
  const dir = generated(api);
  const files = [
    "components/routes/graph/index.tsx", "components/routes/graph/canvas.tsx",
    "components/routes/graph/workspace.tsx", "components/routes/graph/details.tsx",
    "app/school-admin/graph/page.tsx", "query/hooks/use-graph.ts", "components/routes/graph/dial.tsx",
    "components/routes/views/editor.tsx",
    "app/school-admin/graph/loading.tsx", "components/routes/graph/skeleton.tsx", "components/routes/graph/tags.tsx",
  ];
  for (const file of files) {
    const source = read(dir, file);
    expect(() => transformSync(source, { filename: file, jsc: { parser: { syntax: "typescript", tsx: file.endsWith(".tsx") } } })).not.toThrow();
  }
  expect(read(dir, "components/sidebar.tsx")).toContain('acarajePath("/graph")} label="Graph"');
  const page = read(dir, files[0]);
  expect(page).toContain('<option value="">All</option>');
  expect(page).toContain('action: "initial"');
  expect(page).toContain('setFocusInAll(id);');
  const workspace = read(dir, files[2]);
  expect(page).toContain('action: "overview"');
  expect(workspace).toContain("switchMode(selected ?? undefined)");
  expect(workspace).toContain("onSector={showSector}");
  expect(workspace).toContain("{ ...current, expand: false }");
  const dial = read(dir, files[6]);
  expect(dial).toContain("DialGuides");
  expect(workspace).toContain("Save link");
  expect(workspace).toContain("useConnectGraph");
  expect(workspace).toContain("Partial results");
  expect(workspace).toContain('action: "expand"');
  expect(workspace).toContain('action: "search"');
  const details = read(dir, files[3]);
  expect(details).toContain('encodeURIComponent(record.id)');
  expect(details).toContain('tabIndex={-1}');
  expect(details).toContain("Outside this group. Switch to All.");
  const canvas = read(dir, files[1]);
  expect(canvas).toContain("Recenter");
  expect(canvas).toContain("nodesDraggable={!dial}");
  expect(canvas).toContain("nodesConnectable={!dial}");
  expect(details).toContain("useCrudDeleteWithUndo");
  expect(details).toContain("Delete record?");
  expect(read(dir, "app/school-admin/graph/loading.tsx")).toContain("GraphSkeleton");
  expect(read(dir, files[4])).toContain("await requireAuth()");
  expect(read(dir, files[4])).toContain("await readGraph(");
  expect(read(dir, "components/routes/graph/tags.tsx")).toContain("aria-expanded={expanded}");
  expect(canvas).toContain("Inspect point");
  expect(details).toContain("DynamicForm");
  expect(details).toContain('value="links"');
  expect(details).toContain('value="edit"');
  expect(canvas).toContain("deleteKeyCode={null}");
  expect(canvas).toContain("onConnect=");
});

test("merges neighborhoods within the window caps and makes room for a new focus", () => {
  const dir = generated("rest");
  const { mergeGraph } = loadGeneratedModule(dir, "lib/graph/explore.ts");
  const current = { nodes: [node("a"), node("b")], edges: [edge("a", "b")], partial: false };
  const incoming = { nodes: [node("b"), node("c"), node("d")], edges: [edge("a", "b"), edge("b", "c"), edge("c", "d")], partial: false };
  const limits = { nodes: 3, edges: 1 };
  const merged = mergeGraph(current, incoming, "b", limits);
  expect(merged).toEqual({ nodes: [node("a"), node("b"), node("c")], edges: [edge("a", "b")], partial: true });
  expect(mergeGraph(merged, { nodes: [node("d"), node("e")], edges: [edge("d", "e")], partial: false }, "d", limits))
    .toEqual({ nodes: [node("d"), node("e")], edges: [edge("d", "e")], partial: true });
});

test("keeps the overview sample and the selected record after a full expansion", () => {
  const dir = generated("rest");
  const { keepDialSelection } = loadGeneratedModule(dir, "lib/graph/explore.ts");
  const sample = { nodes: [node("a"), node("b"), node("c")], edges: [edge("a", "b"), edge("b", "c")], partial: false };
  const neighborhood = { nodes: [node("d"), node("e"), node("f")], edges: [edge("d", "a"), edge("d", "e")], partial: false };
  const limits = { nodes: 3, edges: 2 };
  expect(keepDialSelection(sample, neighborhood, "d", limits)).toEqual({
    nodes: [node("a"), node("b"), node("d")],
    edges: [edge("a", "b"), edge("d", "a")],
    partial: true,
  });
  expect(keepDialSelection(sample, neighborhood, "a", limits)).toBe(sample);
});

test("traces both directions through cycles without highlighting disconnected edges", () => {
  const dir = generated("rest");
  const { highlightGraph } = loadGeneratedModule(dir, "lib/graph/explore.ts");
  const { edgeId } = loadGeneratedModule(dir, "lib/graph/layout.ts");
  const ab = edge("a", "b");
  const ba = edge("b", "a");
  const bc = edge("b", "c");
  const da = edge("d", "a");
  const edges = [ab, ba, bc, da, edge("e", "f")];
  expect(highlightGraph(edges, "a", 1)).toEqual({
    incoming: new Set([edgeId(ba), edgeId(da)]), outgoing: new Set([edgeId(ab)]), partial: true,
  });
  expect(highlightGraph(edges, "a", 3)).toEqual({
    incoming: new Set([edgeId(ba), edgeId(da), edgeId(ab)]), outgoing: new Set([edgeId(ab), edgeId(ba), edgeId(bc)]), partial: false,
  });
});
