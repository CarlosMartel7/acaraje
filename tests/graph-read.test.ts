import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { generateGraphApi, generateGraphConfig } from "../src/graph/generate";
import { resolveGraphs } from "../src/graph/validate";
import { validateDesignConfig } from "../src/shared/design-config";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { cleanupProjects, generatedProject, schemaFile, snapshot, writeJson, writeSchema } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub, trpcRouterStub, TRPCErrorStub } from "./helpers/generated-module";
import { runCommand } from "./helpers/run-command";
import { createSqliteKysely } from "./helpers/sqlite-kysely";
import { typeCheckPanel } from "./helpers/type-check";

afterAll(cleanupProjects);

const graphPrisma = `
generator client {
  provider = "prisma-client-js"
  output = "../graph-prisma-client"
}
datasource db {
  provider = "sqlite"
  url = "file:./graph.db"
}
model Subject {
  id           Int         @id @map("subject_key")
  title        String      @map("subject_title")
  semester     Int?
  privateNotes String
  formations   Formation[]
  needs        Subject[]   @relation("Prerequisites")
  neededBy     Subject[]   @relation("Prerequisites")
  @@map("subject_records")
}
model Formation {
  id       Int       @id @map("formation_key")
  name     String
  subjects Subject[]
}
`;

const graphSql = `
CREATE TABLE Subject (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  semester INTEGER,
  privateNotes TEXT
);
CREATE TABLE Formation (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE Prerequisite (
  subjectId INTEGER REFERENCES Subject(id),
  neededId INTEGER REFERENCES Subject(id),
  PRIMARY KEY (subjectId, neededId)
);
CREATE TABLE Membership (
  subjectId INTEGER REFERENCES Subject(id),
  formationId INTEGER REFERENCES Formation(id),
  PRIMARY KEY (subjectId, formationId)
);
`;

const fixtures = `
INSERT INTO Subject VALUES (1,'Foundations',1,'internal'),(2,'Algorithms',2,'internal'),(3,'Graphs',3,'internal'),(4,'Logic',1,'internal'),(5,'Networks',4,'internal'),(6,'Literal 50%_done!',4,'internal');
INSERT INTO Formation VALUES (1,'Engineering'),(2,'Math');
INSERT INTO Membership VALUES (1,1),(1,2),(2,1),(3,1),(4,2),(5,2),(6,2);
INSERT INTO Prerequisite VALUES (1,2),(2,3),(3,1),(3,4),(1,3),(3,5);
`;

const graph = {
  id: "subjects", label: "Subjects", model: "Subject", node: { titleField: "title", detailFields: ["semester"] },
  group: { relation: "via:Membership.subjectId.formationId", labelField: "name" },
  edges: [{ relation: "via:Prerequisite.subjectId.neededId", incomingLabel: "Required by", outgoingLabel: "Needs" }],
  layout: { columnField: "semester" },
  limits: { initialNodes: 2, nodes: 4, edges: 4, search: 2 },
};

function generate(api: "rest" | "trpc", orm: "prisma" | "pure-sql", limits: Partial<typeof graph.limits> = graph.limits, categoryField = "semester") {
  const prisma = orm === "prisma";
  const dir = generatedProject({ orm, api, schema: prisma ? graphPrisma : graphSql });
  const definition = prisma ? {
    ...graph, group: { ...graph.group, relation: "formations" }, edges: [{ ...graph.edges[0], relation: "needs" }],
  } : graph;
  const config = validateDesignConfig({
    PANEL: { config: { api } },
    DATABASE: { config: prisma ? { orm } : { orm, provider: "sqlite" } },
    GRAPH: { config: { graphs: [
      { ...definition, limits },
      { ...definition, id: "dial", limits, dial: { enabled: true, categoryField, levelField: "id" } },
      ...(prisma ? [{ ...definition, id: "related-subjects", group: { relation: "needs", labelField: "title" }, limits }] : []),
    ] } },
  });
  if (!config.ok) throw Error(config.issues.join("\n"));
  const file = schemaFile(dir, orm);
  const resolved = resolveGraphs(config.config.GRAPH!.config.graphs, prisma ? prismaParser(file) : sqlParser(file, "Sqlite"), orm);
  if (!resolved.ok) throw Error(resolved.issues.join("\n"));
  writeJson(dir, "acaraje-design.json", config.config);
  generateGraphConfig(resolved.graphs, dir);
  generateGraphApi(orm, "sqlite", api, dir);
  return dir;
}

const auth = (signedIn: boolean) => ({
  requireAuthResponse: async () => signedIn ? { session: { username: "admin" } } : { error: { status: 401 } },
});

function graphRequest(dir: string, api: "rest" | "trpc", database: Record<string, unknown>) {
  const stubs = {
    ...database, "@/lib/auth/require-auth": auth(true), "next/server": nextServerStub,
    "@trpc/server": { TRPCError: TRPCErrorStub }, "@/server/trpc/init": trpcRouterStub(),
  };
  if (api === "trpc") return loadGeneratedModule(dir, "server/trpc/routers/graph.ts", stubs).graphRouter.read.call;
  const handler = loadGeneratedModule(dir, "app/api/graph/route.ts", stubs);
  return async (input: Record<string, string>) => {
    const response = await handler.GET({ url: "http://localhost/api/graph?" + new URLSearchParams(input) });
    expect(response.status).toBe(200);
    return response.body;
  };
}

async function checkGraph(request: ReturnType<typeof graphRequest>) {
  const graph = "subjects";
  const tree = await request({ action: "initial", graph: "dial", group: "1" });
  expect(tree.page.nodes[0]).toMatchObject({ id: "1", category: "1", sectorKey: "1" });
  const overview = await request({ action: "overview", graph: "dial", group: "1" });
  expect(overview.page.nodes.map((n: { id: string }) => n.id)).toEqual(["1", "2", "3"]);
  expect(overview.page.nodes[0]).toEqual({ id: "1", title: "Foundations", fields: [], sectorKey: "1", category: "1", level: "1" });
  expect(JSON.stringify(overview)).not.toMatch(/internal|semester|Networks/);
  expect(overview.page.partial).toBe(false);
  const selected = await request({ action: "expand", graph: "dial", group: "1", id: "1" });
  expect(selected.page.nodes[0].fields).toEqual([{ name: "semester", value: "1" }]);
  const initial = await request({ action: "initial", graph, group: "1" });
  expect(initial.page.nodes.map((node: { id: string }) => node.id)).toEqual(["1", "2"]);
  expect(initial.page.nodes[0]).toEqual({ id: "1", title: "Foundations", column: "1", fields: [{ name: "semester", value: "1" }] });
  expect(initial.page.groups).toEqual([{ id: "1", label: "Engineering" }, { id: "2", label: "Math" }]);
  expect(initial.page.partial).toBe(true);
  const other = await request({ action: "initial", graph, group: "2" });
  expect(other.page.nodes.map((node: { id: string }) => node.id)).toEqual(["1", "4"]);
  expect(await request({ action: "search", graph, group: "1", query: "Graphs" })).toEqual({
    action: "search", search: { results: [{ id: "3", label: "Graphs" }], partial: false },
  });
  expect((await request({ action: "search", graph, query: "o" })).search).toMatchObject({
    results: [{ id: "1", label: "Foundations" }, { id: "2", label: "Algorithms" }], partial: true,
  });
  expect((await request({ action: "search", graph, query: "05" })).search.results).toEqual([{ id: "5", label: "Networks" }]);
  for (const query of ["%", "_", "50%_DONE!"]) {
    expect((await request({ action: "search", graph, group: "1", query })).search).toEqual({ results: [], partial: false });
    expect((await request({ action: "search", graph, group: "2", query })).search).toEqual({
      results: [{ id: "6", label: "Literal 50%_done!" }], partial: false,
    });
  }
  const expanded = await request({ action: "expand", graph, id: "3", group: "1" });
  expect(expanded.page.nodes.map((node: { id: string }) => node.id).sort()).toEqual(["1", "2", "3"]);
  expect(expanded.page.edges.map((edge: { source: string; target: string }) => [edge.source, edge.target])).toEqual([
    ["1", "2"], ["1", "3"], ["2", "3"], ["3", "1"],
  ]);
  expect(expanded.page.links).toContainEqual(expect.objectContaining({ id: "4", direction: "outgoing", outsideGroup: true }));
  expect(JSON.stringify(expanded)).not.toContain("internal");
  const all = await request({ action: "expand", graph, id: "3" });
  expect(all.page.nodes).toHaveLength(4);
  expect(all.page.edges).toHaveLength(4);
  expect(all.page.links).toHaveLength(4);
  expect(all.page.partial).toBe(true);
}

const longText = "界".repeat(2000);

async function checkDatabaseExcerpts(dir: string, database: Record<string, unknown>) {
  const [config] = loadGeneratedModule(dir, "lib/graph/config.json");
  const { graphAdapter } = loadGeneratedModule(dir, "lib/graph/database.ts", database);
  const fields = ["id", "title", "semester"];
  const [node] = await graphAdapter.list(config, fields, {}, 1, undefined, 7);
  const [neighbor] = await graphAdapter.neighbors(config, config.edges[0].relation, fields, 2, false, { group: 3 }, 1);
  const [match] = await graphAdapter.list(config, ["id", "title"], { group: 3 }, 1, "界");
  const [group] = await graphAdapter.groups(config, 1, 3);
  for (const excerpt of [node.title, neighbor.title, match.title, group.name]) {
    expect(excerpt).toBe("界".repeat(501));
  }
  expect(node.semester).toBe(7);
  expect(Number(neighbor.id)).toBe(7);
}

describe("generated bounded graph queries", () => {
  test.each([
    ["rest", "incoming"], ["rest", "outgoing"], ["trpc", "incoming"], ["trpc", "outgoing"],
  ] as const)("%s marks an omitted %s group link when the budget is full", async (api, direction) => {
    const dir = generate(api, "pure-sql", { initialNodes: 2, nodes: 4, edges: 1 });
    const outside = direction === "incoming" ? "(3, 1)" : "(1, 3)";
    for (const omitted of [false, true]) {
      const { db } = createSqliteKysely(graphSql + `
        INSERT INTO Subject VALUES (1,'Root',1,''),(2,'Same group',2,''),(3,'Other group',3,'');
        INSERT INTO Formation VALUES (1,'Engineering'),(2,'Math');
        INSERT INTO Membership VALUES (1,1),(2,1),(3,2);
        INSERT INTO Prerequisite VALUES (1,2)${omitted ? "," + outside : ""};
      `);
      try {
        const request = graphRequest(dir, api, { "@/lib/db": { db } });
        const expanded = await request({ action: "expand", graph: "subjects", id: "1", group: "1" });
        expect(expanded.page.links).toEqual([expect.objectContaining({ id: "2", outsideGroup: false })]);
        expect(expanded.page.partial).toBe(omitted);
      } finally {
        await db.destroy();
      }
    }
  });

  test("SQL direct and reverse links preserve an existing parent", async () => {
    const dir = generate("rest", "pure-sql");
    const { db } = createSqliteKysely(graphSql + fixtures + "ALTER TABLE Subject ADD COLUMN parentId INTEGER REFERENCES Subject(id);");
    try {
      const graph = loadGeneratedModule(dir, "lib/graph/config.json")[0];
      const adapter = loadGeneratedModule(dir, "lib/graph/database.ts", { "@/lib/db": { db } }).graphAdapter;
      const parent = { kind: "sql", target: "Subject", pairs: [{ from: "parentId", to: "id" }] };
      await adapter.connect(graph, parent, 1, 2);
      await adapter.connect(graph, { ...parent, reverse: true, pairs: [{ from: "id", to: "parentId" }] }, 1, 3);
      await expect(adapter.connect(graph, parent, 1, 3)).rejects.toThrow();
      const rows = await db.selectFrom("Subject").select(["id", "parentId"]).orderBy("id").execute();
      expect(rows.slice(0, 3)).toEqual([{ id: 1, parentId: 2 }, { id: 2, parentId: null }, { id: 3, parentId: 1 }]);
    } finally { await db.destroy(); }
  });

  test("Prisma connects the configured inverse without replacing a singular link", async () => {
    const dir = generate("trpc", "prisma");
    const update = jest.fn();
    const prisma = { subject: { update } };
    const adapter = loadGeneratedModule(dir, "lib/graph/database.ts", { "@/lib/prisma": { prisma } }).graphAdapter;
    const graph = loadGeneratedModule(dir, "lib/graph/config.json")[0];
    await adapter.connect(graph, graph.edges[0].relation, 1, 2);
    expect(update).toHaveBeenCalledWith({
      where: { id: 1, needs: { none: { id: 2 } } }, data: { needs: { connect: { id: 2 } } }, select: { id: true },
    });
    await adapter.connect(graph, { kind: "prisma", field: "children", inverse: "parent", many: true, inverseMany: false }, 2, 3);
    expect(update).toHaveBeenCalledWith({
      where: { id: 3, parent: null }, data: { parent: { connect: { id: 2 } } }, select: { id: true },
    });
  });

  test.each(["rest", "trpc"] as const)("%s saves only valid graph links inside the chosen group", async api => {
    const dir = generate(api, "pure-sql");
    const { db } = createSqliteKysely(graphSql + fixtures);
    try {
      const stubs = { "@/lib/db": { db }, "@/lib/auth/require-auth": auth(true), "next/server": nextServerStub,
        "@trpc/server": { TRPCError: TRPCErrorStub }, "@/server/trpc/init": trpcRouterStub() };
      const input = { graph: "subjects", group: "1", source: "2", target: "1", relation: 0 };
      const connect = api === "trpc" ? loadGeneratedModule(dir, "server/trpc/routers/graph.ts", stubs).graphRouter.connect.call
        : async (data: typeof input) => {
          const result = await loadGeneratedModule(dir, "app/api/graph/route.ts", stubs).POST({ json: async () => data });
          if (result.status !== 200) throw Error(result.body.error);
          return result.body;
        };
      await expect(connect(input)).resolves.toEqual({ linked: true });
      await expect(connect(input)).rejects.toThrow();
      await expect(connect({ ...input, target: "5" })).rejects.toThrow();
      await expect(connect({ ...input, target: "2" })).rejects.toThrow();
      await expect(connect({ ...input, relation: 8 })).rejects.toThrow();
      const rows = await db.selectFrom("Prerequisite").selectAll().execute();
      expect(rows).toHaveLength(7);
      expect(rows).toContainEqual({ subjectId: 2, neededId: 1 });
    } finally { await db.destroy(); }
  });

  test.each(["rest", "trpc"] as const)("%s preserves cycles, honors groups and finds records beyond the first page", async (api) => {
    const dir = generate(api, "pure-sql");
    const { db } = createSqliteKysely(graphSql + fixtures);
    try {
      const request = graphRequest(dir, api, { "@/lib/db": { db } });
      await checkGraph(request);
      await db.insertInto("Subject").values({ id: 7, title: longText, semester: 7, privateNotes: "internal" }).execute();
      await db.insertInto("Formation").values({ id: 3, name: longText }).execute();
      await db.insertInto("Membership").values({ subjectId: 7, formationId: 3 }).execute();
      await db.insertInto("Prerequisite").values({ subjectId: 2, neededId: 7 }).execute();
      await checkDatabaseExcerpts(dir, { "@/lib/db": { db } });
    } finally {
      await db.destroy();
    }
  });

  test("focus adds points while retaining other sectors and respecting the cap", async () => {
    const dir = generate("rest", "pure-sql", { initialNodes: 1, nodes: 3 });
    const { db } = createSqliteKysely(graphSql + fixtures);
    try {
      const request = graphRequest(dir, "rest", { "@/lib/db": { db } });
      const args = { action: "overview", graph: "dial", group: "2" };
      const ids = async (sector?: string) => {
        const { page } = await request(sector ? { ...args, sector } : args);
        expect(page.partial).toBe(true);
        return page.nodes.map((n: { id: string }) => n.id);
      };
      expect(await ids()).toEqual(["1", "5", "4"]);
      expect(await ids("5")).toEqual(["1", "5", "6"]);
    } finally {
      await db.destroy();
    }
  });

  test.each(["rest", "trpc"] as const)("%s focuses distinct long categories even when their displayed labels match", async (api) => {
    const dir = generate(api, "pure-sql", { initialNodes: 1, nodes: 4 }, "title");
    const { db } = createSqliteKysely(graphSql);
    const prefix = "Long category ".repeat(50);
    try {
      await db.insertInto("Subject").values([
        { id: 1, title: "Other" },
        { id: 2, title: prefix + "A" },
        { id: 3, title: "Other" },
        { id: 4, title: prefix + "A" },
        { id: 5, title: prefix + "B" },
      ]).execute();
      const request = graphRequest(dir, api, { "@/lib/db": { db } });
      const overview = { action: "overview", graph: "dial" };
      const first = (await request(overview)).page.nodes;
      expect(first.map((node: { id: string }) => node.id)).toEqual(["1", "2", "5", "3"]);
      expect(first[1].category).toEqual(first[2].category);
      expect(first[1].sectorKey).not.toEqual(first[2].sectorKey);
      const focused = (await request({ ...overview, sector: first[1].sectorKey })).page.nodes;
      expect(focused.map((node: { id: string }) => node.id)).toEqual(["1", "2", "5", "4"]);
      const expanded = (await request({ action: "expand", graph: "dial", id: "4" })).page.nodes;
      expect(expanded[0].sectorKey).toBe(first[1].sectorKey);
    } finally {
      await db.destroy();
    }
  });

  test("checks REST authentication before reading the configuration or parsing a request", async () => {
    const dir = generate("rest", "pure-sql");
    const route = loadGeneratedModule(dir, "app/api/graph/route.ts", {
      "@/lib/db": {}, "@/lib/auth/require-auth": auth(false), "next/server": nextServerStub,
    });
    expect(await route.POST({})).toEqual({ status: 401 });
    expect(await route.GET({ url: "invalid" })).toEqual({ status: 401 });
    for (const action of ["overview", "expand"]) {
      expect(await route.GET({ url: "http://localhost/api/graph?graph=dial&action=" + action })).toEqual({ status: 401 });
    }
    const read = loadGeneratedModule(dir, "lib/graph/read.ts", { "@/lib/db": {} }).readGraph;
    await expect(read({ action: "overview", graph: "subjects" })).rejects.toThrow("Dial is disabled");
  });

  test("the default budgets cap a dense graph with more than 200 records", async () => {
    const dir = generate("rest", "pure-sql", {});
    const { db } = createSqliteKysely(graphSql + `
      WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM ids WHERE n < 225)
      INSERT INTO Subject SELECT n, 'Subject ' || n, 1, 'internal' FROM ids;
      INSERT INTO Formation SELECT id, 'Group ' || id FROM Subject WHERE id <= 55;
      INSERT INTO Prerequisite SELECT 1, id FROM Subject WHERE id > 1;
      INSERT INTO Prerequisite SELECT s.id, t.id FROM Subject s CROSS JOIN Subject t
        WHERE s.id BETWEEN 2 AND 40 AND t.id BETWEEN 2 AND 40 AND s.id <> t.id;
    `);
    try {
      const request = graphRequest(dir, "rest", { "@/lib/db": { db } });
      const graph = "subjects";
      const dial = await request({ action: "overview", graph: "dial" });
      expect(dial.page.partial).toBe(true);
      expect(dial.page.nodes).toHaveLength(200);
      expect(dial.page.edges).toHaveLength(500);
      const initial = await request({ action: "initial", graph });
      expect(initial.page).toMatchObject({ partial: true });
      expect(initial.page.nodes).toHaveLength(50);
      expect(initial.page.groups).toHaveLength(50);
      expect(initial.page.edges).toHaveLength(500);
      const expanded = await request({ action: "expand", graph, id: "1" });
      expect(expanded.page).toMatchObject({ partial: true });
      expect(expanded.page.nodes).toHaveLength(200);
      expect(expanded.page.edges).toHaveLength(500);
      const search = await request({ action: "search", graph, query: "Subject" });
      expect(search.search).toMatchObject({ partial: true });
      expect(search.search.results).toHaveLength(20);
    } finally {
      await db.destroy();
    }
  });

  test("queries the Prisma inverse through the protected procedure and projects only the configured fields", async () => {
    const dir = generate("trpc", "prisma");
    const read = jest.fn(async () => [{ id: 1 }]);
    const raw = jest.fn(async () => [{ id: 1, title: "Foundations" }]);
    const connection = { subject: { findMany: read }, $queryRawUnsafe: raw };
    const prisma = { ...connection, $transaction: (readSnapshot: (tx: typeof connection) => unknown) => readSnapshot(connection) };
    const excluded = { router: (procedures: unknown) => procedures, protectedProcedure: { input: () => ({ mutation: () => ({ call: () => { throw Error("unauthorized"); } }), query: () => ({ call: () => { throw Error("unauthorized"); } }) }) } };
    const router = loadGeneratedModule(dir, "server/trpc/routers/graph.ts", { "@/lib/prisma": { prisma }, "@/server/trpc/init": excluded, "@trpc/server": { TRPCError: TRPCErrorStub } });
    expect(() => router.graphRouter.connect.call({})).toThrow("unauthorized");
    expect(() => router.graphRouter.read.call({ action: "initial", graph: "subjects" })).toThrow("unauthorized");
    expect(() => router.graphRouter.read.call({ action: "overview", graph: "dial" })).toThrow("unauthorized");
    expect(read).not.toHaveBeenCalled();
    const adapter = loadGeneratedModule(dir, "lib/graph/database.ts", { "@/lib/prisma": { prisma } }).graphAdapter;
    const config = loadGeneratedModule(dir, "lib/graph/config.json")[0];
    expect(await adapter.neighbors(config, config.edges[0].relation, ["id", "title"], 1, false, {}, 3))
      .toEqual([{ id: 1, title: "Foundations" }]);
    expect(read).toHaveBeenCalledWith({
      select: { id: true }, take: 3, orderBy: { id: "asc" },
      where: { AND: [{}, { neededBy: { some: { id: 1 } } }] },
    });
    expect(raw).toHaveBeenCalledWith(expect.stringContaining("SUBSTR"), 1);
  });

  test.each([["prisma", "trpc"], ["prisma", "rest"], ["pure-sql", "trpc"], ["pure-sql", "rest"]] as const)("generated %s/%s read code type-checks", (orm, api) => {
    expect(typeCheckPanel(generate(api, orm))).toBe("");
  });

  test.each([["prisma", "trpc"], ["pure-sql", "rest"]] as const)("an invalid %s schema update leaves the generated %s panel intact", async (orm, api) => {
    const dir = generate(api, orm);
    const original = orm === "prisma" ? graphPrisma : graphSql;
    writeSchema(dir, orm, original.replace(/\btitle\b/, "name"));
    const before = snapshot(dir);
    const result = await runCommand("update-schema", dir);
    expect(result.exitCodes).toEqual([1]);
    expect(result.output.join("\n")).toContain('title field "Subject.title"');
    expect(result.questions).toEqual([]);
    expect(snapshot(dir)).toEqual(before);
  });
});

// Set this to a directory with prisma@5.22.0 and @prisma/client@5.22.0 installed.
const prismaHome = process.env.ACARAJE_GRAPH_PRISMA_DIR;
const prismaTest = prismaHome ? test : test.skip;
prismaTest.each(["rest", "trpc"] as const)("Prisma SQLite exercises the generated %s graph", async (api) => {
  const dir = generate(api, "prisma");
  const schema = schemaFile(dir, "prisma");
  const dependencies = path.join(prismaHome!, "node_modules");
  fs.renameSync(path.join(dir, "node_modules"), path.join(dir, "fixture-dependencies"));
  fs.symlinkSync(dependencies, path.join(dir, "node_modules"), "dir");
  const cli = path.join(dependencies, "prisma", "build", "index.js");
  execFileSync(process.execPath, [cli, "db", "push", "--skip-generate", "--schema", schema], { cwd: dir });
  execFileSync(process.execPath, [cli, "generate", "--schema", schema], { cwd: dir });
  const { PrismaClient } = require(path.join(dir, "graph-prisma-client"));
  const prisma = new PrismaClient();
  try {
    await prisma.formation.createMany({ data: [{ id: 1, name: "Engineering" }, { id: 2, name: "Math" }] });
    const titles = ["Foundations", "Algorithms", "Graphs", "Logic", "Networks", "Literal 50%_done!"];
    for (const [index, title] of titles.entries()) {
      await prisma.subject.create({ data: { id: index + 1, title, semester: [1, 2, 3, 1, 4, 4][index], privateNotes: "internal" } });
    }
    const keys = (ids: number[]) => ids.map((id) => ({ id }));
    await prisma.formation.update({ where: { id: 1 }, data: { subjects: { connect: keys([1, 2, 3]) } } });
    await prisma.formation.update({ where: { id: 2 }, data: { subjects: { connect: keys([1, 4, 5, 6]) } } });
    for (const [id, needs] of [[1, [2, 3]], [2, [3]], [3, [1, 4, 5]]] as const) {
      await prisma.subject.update({ where: { id }, data: { needs: { connect: keys([...needs]) } } });
    }
    const request = graphRequest(dir, api, { "@/lib/prisma": { prisma } });
    await checkGraph(request);
    const grouped = await request({ action: "initial", graph: "related-subjects", group: "3" });
    expect(grouped.page.nodes.map((node: { id: string }) => node.id)).toEqual(["1", "2"]);
    const matching = await request({ action: "search", graph: "related-subjects", group: "3", query: "Algorithms" });
    expect(matching.search.results).toEqual([{ id: "2", label: "Algorithms" }]);
    await prisma.subject.create({ data: { id: 7, title: longText, semester: 7, privateNotes: "internal" } });
    await prisma.formation.create({ data: { id: 3, name: longText, subjects: { connect: [{ id: 7 }] } } });
    await prisma.subject.update({ where: { id: 2 }, data: { needs: { connect: [{ id: 7 }] } } });
    await checkDatabaseExcerpts(dir, { "@/lib/prisma": { prisma } });
    const { connectGraph } = loadGeneratedModule(dir, "lib/graph/read.ts", { "@/lib/prisma": { prisma } });
    const link = { graph: "subjects", source: "2", target: "1", relation: 0 };
    await expect(connectGraph(link)).resolves.toEqual({ linked: true });
    await expect(connectGraph(link)).rejects.toThrow();
    expect(await prisma.subject.count({ where: { id: 2, needs: { some: { id: 1 } } } })).toBe(1);
  } finally {
    await prisma.$disconnect();
  }
}, 30_000);
