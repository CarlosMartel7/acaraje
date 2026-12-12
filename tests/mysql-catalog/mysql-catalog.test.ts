/**
 * The MySQL catalog read and Database Views pages against a real MySQL 8 server. Opt-in, because it
 * starts a throwaway MySQL container with Docker (the helpers tests/audit-db uses):
 *
 *   npm run test:mysql
 *
 * Regression (PR #32 audit): the required `columns` catalog query aliased GENERATION_EXPRESSION as
 * `generated`, a reserved word since MySQL 8.0, so every MySQL 8 catalog read failed (ERROR 1064)
 * and neither tables nor views were ever verified.
 *
 * Each catalog query runs as scripts/acaraje-catalog.ts runs it, through both clients a panel may
 * have: Kysely (pure-SQL panels, mysql2) and a $queryRawUnsafe over the same server (Prisma
 * panels). The views it lists are then read by a view's page from a pure-SQL and a Prisma panel.
 */
import fs from "fs";
import path from "path";
import { sql } from "kysely";

import { CATALOG_QUERIES, QueryResults, normalizeCatalog } from "../../src/metadata/catalog";
import { generateRestOfApi } from "../../src/steps/generate-rest-of-api";
import writeParsedViews from "../../templates/lib/parsed-views";
import { TestDatabase, freshDatabase, stopDatabases } from "../audit-db/databases";
import { cleanupProjects, generatedProject } from "../helpers/generated-project";
import { loadGeneratedModule } from "../helpers/generated-module";

const ENABLED = process.env.npm_lifecycle_event === "test:mysql" || process.env.ACARAJE_MYSQL_E2E === "1";

jest.setTimeout(10 * 60 * 1000);

const TABLES = `
CREATE TABLE orders (
  id INT PRIMARY KEY,
  total INT NOT NULL,
  doubled INT GENERATED ALWAYS AS (total * 2) STORED
);
`;

const ROWS = `INSERT INTO orders (id, total) VALUES (1, 30), (2, 10), (3, 20), (4, 10);`;

const VIEWS = `
CREATE VIEW \`Order Labels\` AS SELECT id, CONCAT('Order #', id) AS \`Label\`, total FROM orders;
CREATE VIEW order_counts AS SELECT total, COUNT(*) AS orders FROM orders GROUP BY total;
`;

const PRISMA_SCHEMA = `
datasource db {
  provider = "mysql"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model orders {
  id      Int  @id
  total   Int
  doubled Int?
}
`;

type Client = { name: "kysely" | "prisma"; query: (sql: string) => Promise<unknown[]> };

// As the catalog script runs them: the first candidate that succeeds, else the last error. Rows
// pass through JSON, as the script prints them.
async function readCatalog(client: Client): Promise<QueryResults> {
  const results: QueryResults = {};
  for (const [name, query] of Object.entries(CATALOG_QUERIES.mysql)) {
    let last = "no query";
    for (const candidate of query.sql) {
      try {
        const rows = await client.query(candidate);
        results[name] = { rows: JSON.parse(JSON.stringify(rows, (_key, value) => (typeof value === "bigint" ? value.toString() : value))) };
        break;
      } catch (error) {
        last = error instanceof Error ? error.message : String(error);
      }
    }
    results[name] ??= { error: last };
  }
  return results;
}

/** "@/lib/prisma" over the same server: $queryRawUnsafe with the compiled query's parameters bound. */
function prismaOver(database: TestDatabase) {
  return { $queryRawUnsafe: (query: string, ...params: unknown[]) => database.query(query, params) };
}

(ENABLED ? describe : describe.skip)("MySQL 8 catalog read and view pages", () => {
  let database: TestDatabase;
  let clients: Client[];

  beforeAll(async () => {
    database = await freshDatabase("mysql");
    await database.exec(`${TABLES}${ROWS}${VIEWS}`);
    const prisma = prismaOver(database);
    clients = [
      { name: "kysely", query: async (statement) => (await sql.raw(statement).execute(database.db)).rows as unknown[] },
      { name: "prisma", query: (statement) => prisma.$queryRawUnsafe(statement) as Promise<unknown[]> },
    ];
  });

  afterAll(async () => {
    await database?.close();
    stopDatabases();
    cleanupProjects();
  });

  test("every required catalog query runs, through both clients, and lists the tables and views", async () => {
    for (const client of clients) {
      const results = await readCatalog(client);
      const failed = Object.entries(results).filter(([, result]) => "error" in result);
      // view-dependencies is optional (MySQL 8.0.13+); everything this server supports must run.
      expect({ client: client.name, failed }).toEqual({ client: client.name, failed: [] });

      const normalized = normalizeCatalog("mysql", results);
      if (!normalized.ok) throw new Error(normalized.error);
      const { catalog } = normalized;
      expect(catalog.tables.map((table) => table.name)).toEqual(["orders"]);
      expect(catalog.tables[0].columns.find((column) => column.name === "doubled")).toMatchObject({ generated: expect.stringContaining("total") });
      expect(catalog.views!.map((view) => [view.name, view.columns.map((column) => column.name)])).toEqual([
        ["Order Labels", ["id", "Label", "total"]],
        ["order_counts", ["total", "orders"]],
      ]);
      expect(catalog.views![0].dependsOn).toEqual([{ schema: expect.any(String), name: "orders", kind: "table" }]);
    }
  });

  test("a view's page reads its rows from pure-SQL and Prisma panels, and refuses a table put in its place", async () => {
    const normalized = normalizeCatalog("mysql", await readCatalog(clients[0]));
    if (!normalized.ok) throw new Error(normalized.error);
    const snapshot: SchemaMetadata.ViewSnapshot = {
      status: "verified",
      verifiedAt: "2026-12-11T12:00:00.000Z",
      dialect: "mysql",
      views: normalized.catalog.views,
      unavailable: [],
    };
    const labels = snapshot.status === "verified" ? snapshot.views!.find((view) => view.name === "Order Labels")!.id : "";
    const counts = snapshot.status === "verified" ? snapshot.views!.find((view) => view.name === "order_counts")!.id : "";

    const panels = {
      "pure-sql": generatedProject({ orm: "pure-sql", provider: "mysql", schema: TABLES }),
      prisma: generatedProject({ orm: "prisma", schema: PRISMA_SCHEMA }),
    };
    const reads: Record<string, (id: string, request: Views.RowsRequest) => Promise<any>> = {};
    for (const [orm, dir] of Object.entries(panels)) {
      generateRestOfApi("rest", dir);
      fs.writeFileSync(path.join(dir, "lib", "parsed-views.ts"), writeParsedViews(snapshot).toString());
      const lib = loadGeneratedModule(dir, "lib/views/read.ts", { "@/lib/db": { db: database.db }, "@/lib/prisma": { prisma: prismaOver(database) } });
      reads[orm] = (id, request) => lib.readViewRows(id, request);
    }

    for (const orm of ["pure-sql", "prisma"]) {
      const read = reads[orm];
      const page = await read(labels, { pageSize: 2, page: 2, sortField: "total", sortOrder: "asc" });
      expect({ orm, page: page.data }).toMatchObject({ orm, page: { total: 4, pageCount: 2 } });
      expect(page.data.records.map((record: { id: number }) => Number(record.id))).toEqual([3, 1]);
      expect((await read(labels, { search: "order #4" })).data.records.map((record: { Label: string }) => record.Label)).toEqual(["Order #4"]);
      const filters = { type: "group", combinator: "and", children: [{ field: "total", operator: "lte", value: "10" }] };
      expect((await read(labels, { filters })).data.records.map((record: { id: number }) => Number(record.id))).toEqual([2, 4]);
      expect((await read(counts, {})).data.total).toBe(3);
    }

    await database.exec(`DROP VIEW \`Order Labels\`; CREATE TABLE \`Order Labels\` AS SELECT id, CONCAT('Order #', id) AS \`Label\`, total FROM orders;`);
    for (const orm of ["pure-sql", "prisma"]) {
      expect({ orm, result: await reads[orm](labels, {}) }).toMatchObject({
        orm,
        result: { ok: false, status: 500, failure: { kind: "drift", message: expect.stringContaining("is no longer a view"), synchronize: true } },
      });
    }
  });
});
