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

test.each(["rest", "trpc"] as const)("%s emits a sidebar entry, graph and group controls, and a read-only canvas", (api) => {
  const dir = generated(api);
  const files = ["components/routes/graph/index.tsx", "components/routes/graph/canvas.tsx", "app/school-admin/graph/page.tsx", "query/hooks/use-graph.ts"];
  for (const file of files) {
    const source = read(dir, file);
    expect(() => transformSync(source, { filename: file, jsc: { parser: { syntax: "typescript", tsx: file.endsWith(".tsx") } } })).not.toThrow();
  }
  expect(read(dir, "components/sidebar.tsx")).toContain('acarajePath("/graph")} label="Graph"');
  const page = read(dir, files[0]);
  expect(page).toContain('<option value="">All</option>');
  expect(page).toContain('action: "initial"');
  expect(page).toContain("Partial results");
  const canvas = read(dir, files[1]);
  expect(canvas).toContain("Recenter");
  expect(canvas).toContain("nodesDraggable={false}");
  expect(canvas).toContain("nodesConnectable={false}");
  expect(canvas).toContain("deleteKeyCode={null}");
});
