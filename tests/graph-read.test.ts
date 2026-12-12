import { generateGraphApi, generateGraphConfig } from "../src/graph/generate";
import { GraphDefinition, resolveGraphs } from "../src/graph/validate";
import { validateDesignConfig } from "../src/shared/design-config";
import { sqlParser } from "../src/steps/sql-parser";
import { cleanupProjects, generatedProject, schemaFile } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub, trpcRouterStub, TRPCErrorStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";
import { typeCheckPanel } from "./helpers/type-check";

afterAll(cleanupProjects);

export const graphSql = `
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
INSERT INTO Subject VALUES (1,'Foundations',1,'internal'),(2,'Algorithms',2,'internal'),(3,'Graphs',3,'internal'),(4,'Logic',1,'internal'),(5,'Networks',4,'internal');
INSERT INTO Formation VALUES (1,'Engineering'),(2,'Math');
INSERT INTO Membership VALUES (1,1),(1,2),(2,1),(3,1),(4,2),(5,2);
INSERT INTO Prerequisite VALUES (1,2),(2,3),(3,1),(3,4),(1,3);
`;

const graph = {
  id: "subjects", label: "Subjects", model: "Subject", node: { titleField: "title", detailFields: ["semester"] },
  group: { relation: "via:Membership.subjectId.formationId", labelField: "name" },
  edges: [{ relation: "via:Prerequisite.subjectId.neededId", incomingLabel: "Required by", outgoingLabel: "Needs" }],
  limits: { initialNodes: 2, nodes: 4, edges: 8, search: 2 },
};

function generate(api: "rest" | "trpc", orm: "prisma" | "pure-sql") {
  // The Prisma adapter is checked below with a resolved native relation and captured query arguments.
  const dir = generatedProject({ orm, api, ...(orm === "pure-sql" ? { schema: graphSql } : {}) });
  const config = validateDesignConfig({
    DATABASE: { config: { orm: "pure-sql", provider: "sqlite" } },
    GRAPH: { config: { graphs: [graph] } },
  });
  if (!config.ok) throw Error(config.issues.join("\n"));
  let definitions: GraphDefinition[];
  if (orm === "pure-sql") {
    const resolved = resolveGraphs(config.config.GRAPH!.config.graphs, sqlParser(schemaFile(dir, orm), "Sqlite"), orm);
    if (!resolved.ok) throw Error(resolved.issues.join("\n"));
    definitions = resolved.graphs;
  } else {
    const { group, ...base } = config.config.GRAPH!.config.graphs[0];
    definitions = [{
      ...base, idKind: "int", searchTitle: true, edges: [{
        ...base.edges[0], relation: { kind: "prisma", field: "needs", inverse: "neededBy", target: "Subject", many: true, inverseMany: true },
      }],
    }];
  }
  generateGraphConfig(definitions, dir);
  generateGraphApi(orm, "sqlite", api, dir);
  return dir;
}

const auth = (signedIn: boolean) => ({
  requireAuthResponse: async () => signedIn ? { session: { username: "admin" } } : { error: { status: 401 } },
});

describe("generated bounded graph queries", () => {
  test.each(["rest", "trpc"] as const)("%s preserves cycles, honors groups and finds records beyond the first page", async (api) => {
    const dir = generate(api, "pure-sql");
    const { db } = createSqliteKysely(graphSql + fixtures);
    try {
      const stubs = {
        "@/lib/db": { db }, "@/lib/auth/require-auth": auth(true),
        "next/server": nextServerStub, "@trpc/server": { TRPCError: TRPCErrorStub },
        "@/server/trpc/init": trpcRouterStub(),
      };
      const request = api === "rest"
        ? async (input: Record<string, string>) => {
            const url = "http://localhost/api/graph?" + new URLSearchParams(input);
            const handler = loadGeneratedModule(dir, "app/api/graph/route.ts", stubs);
            const response = await handler.GET({ url });
            expect(response.status).toBe(200);
            return response.body;
          }
        : (input: Record<string, string>) => loadGeneratedModule(dir, "server/trpc/routers/graph.ts", stubs).graphRouter.read.call(input);
      const graph = "subjects";
      const initial = await request({ action: "initial", graph, group: "1" });
      expect(initial.page.nodes.map((node: any) => node.id)).toEqual(["1", "2"]);
      expect(initial.page.groups).toHaveLength(2);
      expect(initial.page.partial).toBe(true);
      const other = await request({ action: "initial", graph, group: "2" });
      expect(other.page.nodes.map((node: any) => node.id)).toEqual(["1", "4"]);
      expect(await request({ action: "search", graph, group: "1", query: "Graphs" })).toEqual({
        action: "search", search: { results: [{ id: "3", label: "Graphs" }], partial: false },
      });
      expect((await request({ action: "search", graph, group: "1", query: "%" })).search.results).toEqual([]);
      const expanded = await request({ action: "expand", graph, id: "3", group: "1" });
      expect(expanded.page.nodes.map((node: any) => node.id).sort()).toEqual(["1", "2", "3"]);
      expect(expanded.page.edges.map((edge: any) => [edge.source, edge.target])).toEqual([
        ["1","2"], ["1","3"], ["2","3"], ["3","1"],
      ]);
      expect(expanded.page.links).toContainEqual(expect.objectContaining({ id: "4", outsideGroup: true }));
      expect(JSON.stringify(expanded)).not.toContain("internal");
    } finally {
      await db.destroy();
    }
  });

  test("checks REST authentication before reading the configuration or parsing a request", async () => {
    const dir = generate("rest", "pure-sql");
    const route = loadGeneratedModule(dir, "app/api/graph/route.ts", {
      "@/lib/db": {}, "@/lib/auth/require-auth": auth(false), "next/server": nextServerStub,
    });
    expect(await route.GET({ url: "invalid" })).toEqual({ status: 401 });
  });

  test("queries the Prisma inverse through the protected procedure and projects only the configured fields", async () => {
    const dir = generate("trpc", "prisma");
    const read = jest.fn(async () => [{ id: 1, title: "Foundations", semester: 1 }]);
    const prisma = { subject: { findMany: read } };
    const excluded = { router: (procedures: unknown) => procedures, protectedProcedure: { input: () => ({ query: () => ({ call: () => { throw Error("unauthorized"); } }) }) } };
    const router = loadGeneratedModule(dir, "server/trpc/routers/graph.ts", { "@/lib/prisma": { prisma }, "@/server/trpc/init": excluded, "@trpc/server": { TRPCError: TRPCErrorStub } });
    expect(() => router.graphRouter.read.call({ action: "initial", graph: "subjects" })).toThrow("unauthorized");
    expect(read).not.toHaveBeenCalled();
    const adapter = loadGeneratedModule(dir, "lib/graph/database.ts", { "@/lib/prisma": { prisma } }).graphAdapter;
    const config = loadGeneratedModule(dir, "lib/graph/config.json")[0];
    await adapter.neighbors(config, config.edges[0].relation, ["id", "title"], 1, false, {}, 3);
    expect(read).toHaveBeenCalledWith({
      select: { id: true, title: true }, take: 3, orderBy: { id: "asc" },
      where: { AND: [{}, { neededBy: { some: { id: 1 } } }] },
    });
  });

  test.each([["prisma", "trpc"], ["pure-sql", "rest"]] as const)("generated %s/%s read code type-checks", (orm, api) => {
    expect(typeCheckPanel(generate(api, orm))).toBe("");
  });
});
