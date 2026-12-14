import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub, trpcRouterStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

afterAll(cleanupProjects);

const sql = `
CREATE TABLE Empty (
  id INTEGER PRIMARY KEY
);
CREATE TABLE Missing (
  id INTEGER PRIMARY KEY
);
`;

const prismaSchema = `
datasource db {
  provider = "sqlite"
  url = "file:./test.db"
}
model Empty {
  id Int @id
}
model Missing {
  id Int @id
}
`;

describe.each(["prisma", "pure-sql"] as const)("%s database stats", (orm) => {
  test.each(["rest", "trpc"] as const)("%s distinguishes a failed count, an empty table and a failed connection", async (api) => {
    const dir = generatedProject({ orm, api, schema: orm === "prisma" ? prismaSchema : sql });
    generateRestOfApi(api, dir);
    let online = true;
    const probe = jest.fn(async (query: TemplateStringsArray) => {
      expect(query[0]).toEqual("SELECT 1");
      if (!online) throw new Error("database connection failed");
    });
    const emptyCount = jest.fn(async () => 0);
    const missingCount = jest.fn(async () => { throw new Error("cannot count"); });
    const sqlite = orm === "pure-sql" ? createSqliteKysely(sql.split("CREATE TABLE Missing")[0]) : null;
    const stubs = {
      "next/server": nextServerStub,
      "@/server/trpc/init": trpcRouterStub(),
      "@/lib/prisma": { prisma: { $queryRaw: probe, empty: { count: emptyCount }, missing: { count: missingCount } } },
      "@/lib/db": { db: sqlite?.db },
    };
    const readStats = api === "rest"
      ? async () => {
          const result = await loadGeneratedModule(dir, "app/api/stats/route.ts", stubs).GET();
          expect(result.status).toBe(200);
          return result.body;
        }
      : async () => loadGeneratedModule(dir, "server/trpc/routers/stats.ts", stubs).statsRouter.get.call();

    try {
      expect(await readStats()).toMatchObject({
        databaseReachable: true,
        totalModels: 2,
        modelsOverview: [{ name: "Empty", recordCount: 0 }, { name: "Missing", recordCount: null }],
      });
      online = false;
      sqlite?.close();
      expect(await readStats()).toMatchObject({
        databaseReachable: false,
        totalModels: 2,
        modelsOverview: [{ name: "Empty", recordCount: null }, { name: "Missing", recordCount: null }],
      });
      if (orm === "prisma") {
        expect(probe).toHaveBeenCalledTimes(2);
        expect(emptyCount).toHaveBeenCalledTimes(1);
        expect(missingCount).toHaveBeenCalledTimes(1);
      }
    } finally {
      if (online) sqlite?.close();
    }
  });
});
