import fs from "node:fs";
import path from "node:path";
import { generateGraphApi, generateGraphConfig, GRAPH_CONFIG_FILE } from "../src/graph/generate";
import { generateComponents } from "../src/steps/generate-components";
import { writePackageJson } from "../templates/config/package.json";
import { cleanupProjects, generatedProject, read, snapshot, writeJson, writeSchema } from "./helpers/generated-project";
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

test.each(["rest", "trpc"] as const)("an existing %s panel needs the Dial code and dependencies before enabling it", async (api) => {
  const dir = generatedProject({ orm: "pure-sql", api, schema });
  generateGraphConfig([], dir);
  const design = JSON.parse(read(dir, "acaraje-design.json"));
  const dial = { enabled: true, categoryField: "title", levelField: "id" };
  writeJson(dir, "acaraje-design.json", { ...design, GRAPH: { config: { graphs: [{ ...graph, dial }] } } });

  const before = snapshot(dir);
  const rejected = await runCommand("update-schema", dir);
  expect(rejected.exitCodes).toEqual([1]);
  expect(rejected.output.join("\n")).toContain("does not have the Graph files and dependencies needed for Dial");
  expect(rejected.questions).toEqual([]);
  expect(snapshot(dir)).toEqual(before);

  generateGraphApi("pure-sql", "sqlite", api, dir);
  generateComponents("Acaraje", api, dir);
  const beforeDependencies = snapshot(dir);
  const missingDependencies = await runCommand("update-schema", dir);
  expect(missingDependencies.exitCodes).toEqual([1]);
  expect(missingDependencies.questions).toEqual([]);
  expect(snapshot(dir)).toEqual(beforeDependencies);

  const contract = path.join(dir, "lib", "graph", "contract.ts");
  fs.writeFileSync(contract, fs.readFileSync(contract, "utf8").replace(/\r?\n/g, "\r\n"));
  fs.writeFileSync(path.join(dir, "package.json"), writePackageJson("sqlite", api).toString());
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  const update = await runCommand("update-schema", dir, { confirms: [true, true] });
  expect(update.exitCodes).toEqual([]);
  expect(JSON.parse(read(dir, GRAPH_CONFIG_FILE))[0].dial).toMatchObject(dial);
});
