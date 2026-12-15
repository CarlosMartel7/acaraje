import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sql } from "kysely";
import { freshDatabase, stopDatabases } from "./audit-db/databases";
import { loadGeneratedModule } from "./helpers/generated-module";
import writeGraphDisplay from "../templates/lib/graph/display";

const live = process.env.ACARAJE_GRAPH_DB === "1" ? test : test.skip;
afterAll(stopDatabases);

live.each(["postgresql", "mysql"] as const)("%s ranks and focuses case-distinct sectors", async (dialect) => {
  const database = await freshDatabase(dialect);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-graph-sectors-"));
  try {
    const collation = dialect === "mysql" ? " COLLATE utf8mb4_0900_ai_ci" : "";
    await database.exec(`CREATE TABLE subjects (id INT PRIMARY KEY, title VARCHAR(80), category TEXT${collation})`);
    await database.exec("INSERT INTO subjects VALUES " +
      "(1,'First','Math'),(2,'Second','Math'),(3,'Third','Math')," +
      "(4,'Fourth','math'),(5,'Fifth','math'),(6,'Sixth','Science')");
    fs.writeFileSync(path.join(dir, "display.ts"), writeGraphDisplay(dialect).toString());
    const { overviewQuery } = loadGeneratedModule(dir, "display.ts");
    const overview = (selection: { limit: number; sector?: string }) =>
      overviewQuery(["subjects"], "id", "title", "category", "id", sql`1 = 1`, selection).execute(database.db);

    const { rows } = await overview({ limit: 3 });
    expect(rows.map((row: { category: string }) => row.category)).toEqual(["Math", "math", "Science"]);
    const focused = await overview({ limit: 4, sector: rows[1].sector_key });
    expect(focused.rows.map((row: { id: number }) => row.id)).toEqual([1, 4, 6, 5]);

    const prefix = "Long category ".repeat(150);
    await database.db.insertInto("subjects").values([
      { id: 7, title: "Long A", category: prefix + "A" },
      { id: 8, title: "Long B", category: prefix + "B" },
    ]).execute();
    const expanded = await overview({ limit: 5 });
    expect(expanded.rows.map((row: { id: number }) => row.id)).toEqual([1, 4, 6, 7, 8]);
    expect(expanded.rows[3].category).toBe(expanded.rows[4].category);
    expect(expanded.rows[3].sector_key).not.toBe(expanded.rows[4].sector_key);
  } finally {
    await database.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 180_000);
