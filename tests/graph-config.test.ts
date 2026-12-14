import fs from "fs";
import path from "path";
import { cleanupProjects, generatedProject, schemaFile, writeJson } from "./helpers/generated-project";
import { generateGraphConfig, GRAPH_CONFIG_FILE } from "../src/graph/generate";
import { resolveGraphs } from "../src/graph/validate";
import { validateDesignConfig } from "../src/shared/design-config";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { loadUpdateConfig } from "../src/update/config";
import { buildUpdatePlan } from "../src/update/plan";

afterAll(cleanupProjects);

const sql = `
CREATE TABLE Subject (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  semester INTEGER,
  parentId INTEGER REFERENCES Subject(id),
  passwordHash TEXT
);
CREATE TABLE Formation (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE Membership (
  subjectId INTEGER NOT NULL REFERENCES Subject(id),
  formationId INTEGER NOT NULL REFERENCES Formation(id),
  PRIMARY KEY (subjectId, formationId)
);
`;

const prisma = `
datasource db {
  provider = "sqlite"
  url = env("DATABASE_URL")
}
model Subject {
  id Int @id
  name String
  semester Int
  prerequisites Subject[] @relation("Required")
  unlocks Subject[] @relation("Required")
  formations Formation[]
}
model Formation {
  id Int @id
  name String
  subjects Subject[]
}
`;

const graph = {
  id: "subject-tree", label: "Subjects", model: "Subject",
  node: { titleField: "name", detailFields: ["semester"] },
  layout: { columnField: "semester" },
  edges: [{ relation: "parentId", incomingLabel: "Children", outgoingLabel: "Parent" }],
  group: { relation: "via:Membership.subjectId.formationId", labelField: "name" },
};

function design(input: unknown, orm: "prisma" | "pure-sql") {
  const result = validateDesignConfig({
    DATABASE: { config: orm === "prisma" ? { orm } : { orm, provider: "sqlite" } },
    GRAPH: { config: { graphs: [input] } },
  });
  if (!result.ok) throw Error(result.issues.join("\n"));
  return result.config;
}

test("resolves SQL keys, reverse relationships and join-table memberships", () => {
  const dir = generatedProject({ orm: "pure-sql", schema: sql });
  const schema = sqlParser(schemaFile(dir, "pure-sql"), "Sqlite");
  const definition = design({
    ...graph,
    edges: [{ ...graph.edges[0], relation: "incoming:Subject.parentId" }],
  }, "pure-sql").GRAPH!.config.graphs;
  const result = resolveGraphs(definition, schema, "pure-sql");
  expect(result).toMatchObject({
    ok: true,
    graphs: [{
      idKind: "int",
      edges: [{ relation: { kind: "sql", target: "Subject", pairs: [{ from: "id", to: "parentId" }] } }],
      group: { relation: {
        kind: "join", table: "Membership", target: "Formation",
        sourcePairs: [{ from: "subjectId", to: "id" }], targetPairs: [{ from: "formationId", to: "id" }],
      } },
    }],
  });
});

test("resolves named Prisma self-relations and group list fields", () => {
  const dir = generatedProject({ orm: "prisma", schema: prisma });
  const schema = prismaParser(schemaFile(dir, "prisma"));
  const definition = design({
    ...graph,
    edges: [{ ...graph.edges[0], relation: "prerequisites" }],
    group: { relation: "formations", labelField: "name" },
  }, "prisma").GRAPH!.config.graphs;
  expect(resolveGraphs(definition, schema, "prisma")).toMatchObject({
    ok: true, graphs: [{
      edges: [{ relation: { kind: "prisma", field: "prerequisites", inverse: "unlocks" } }],
      group: { relation: { kind: "prisma", target: "Formation", field: "formations", inverse: "subjects" } },
    }],
  });
});

test("reports invalid fields, unsupported CRUD identities and missing relations without replacing the generated config", () => {
  const dir = generatedProject({ orm: "pure-sql", schema: sql });
  const schemaPath = schemaFile(dir, "pure-sql");
  const schema = sqlParser(schemaPath, "Sqlite");
  const config = design(graph, "pure-sql");
  writeJson(dir, "acaraje-design.json", config);
  const resolved = resolveGraphs(config.GRAPH!.config.graphs, schema, "pure-sql");
  if (!resolved.ok) throw Error(resolved.issues.join("\n"));
  generateGraphConfig(resolved.graphs, dir);
  const generated = path.join(dir, GRAPH_CONFIG_FILE);
  const before = fs.readFileSync(generated, "utf-8");
  const changed = sql.replace("id INTEGER PRIMARY KEY", "key INTEGER PRIMARY KEY")
    .replace("name TEXT NOT NULL,", "title TEXT NOT NULL,").replace("  parentId INTEGER REFERENCES Subject(id),\n", "");
  fs.writeFileSync(schemaPath, changed);
  const loaded = loadUpdateConfig(dir);
  if (!loaded.ok) throw Error(loaded.message);
  expect(buildUpdatePlan(loaded.config, dir)).toEqual({
    ok: false, message: expect.stringMatching(/subject-tree[\s\S]*single primary key[\s\S]*Subject.name[\s\S]*Subject.parentId/),
  });
  expect(fs.readFileSync(generated, "utf-8")).toBe(before);
  expect(resolveGraphs(design({ ...graph, node: { titleField: "passwordHash" } }, "pure-sql").GRAPH!.config.graphs, schema, "pure-sql"))
    .toMatchObject({ ok: false, issues: [expect.stringContaining("Subject.passwordHash")] });
});
