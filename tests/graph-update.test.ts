import fs from "node:fs";
import path from "node:path";
import { generateGraphConfig, GRAPH_CONFIG_FILE } from "../src/graph/generate";
import { cleanupProjects, generatedProject, read, writeJson, writeSchema } from "./helpers/generated-project";
import { runCommand } from "./helpers/run-command";

const schema = `CREATE TABLE Subject (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  parentId INTEGER REFERENCES Subject(id)
);`;
const graph = {
  id: "subjects", model: "Subject", label: "Subjects", node: { titleField: "title" },
  edges: [{ relation: "parentId", incomingLabel: "Required by", outgoingLabel: "Needs" }],
};

afterAll(cleanupProjects);

test.each(["rest", "trpc"] as const)("update-schema publishes valid graph changes in %s panels", async (api) => {
  const dir = generatedProject({ orm: "pure-sql", api, schema });
  generateGraphConfig([], dir);
  const design = JSON.parse(read(dir, "acaraje-design.json"));
  async function apply(graphs: typeof graph[]) {
    writeJson(dir, "acaraje-design.json", { ...design, GRAPH: { config: { graphs } } });
    fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
    const outcome = await runCommand("update-schema", dir, { confirms: [true, true] });
    expect(outcome.exitCodes).toEqual([]);
    return JSON.parse(read(dir, GRAPH_CONFIG_FILE));
  }
  const added = await apply([graph]);
  expect(added).toEqual([expect.objectContaining({ id: "subjects", label: "Subjects" })]);

  const before = read(dir, GRAPH_CONFIG_FILE);
  const dial = { enabled: true, categoryField: "title", levelField: "missingLevel" };
  writeJson(dir, "acaraje-design.json", { ...design, GRAPH: { config: { graphs: [{ ...graph, dial }] } } });
  const invalid = await runCommand("update-schema", dir);
  expect(invalid.exitCodes).toEqual([1]);
  expect(invalid.output.join("\n")).toContain("Subject.missingLevel");
  expect(read(dir, GRAPH_CONFIG_FILE)).toEqual(before);

  writeSchema(dir, "pure-sql", schema.replace("title TEXT", "name TEXT"));
  const renamed = await apply([{ ...graph, label: "Course prerequisites", node: { titleField: "name" } }]);
  expect(renamed).toEqual([expect.objectContaining({ label: "Course prerequisites", node: expect.objectContaining({ titleField: "name" }) })]);
  expect(read(dir, "lib", "parsed-schema.ts")).toContain('"name": "name"');

  expect(await apply([])).toEqual([]);
});
