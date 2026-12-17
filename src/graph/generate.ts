import fs from "fs";
import path from "path";
import type { ApiLayer } from "../shared/api-layer";
import writeContract, { DIAL_CONTRACT_MARKER } from "../../templates/lib/graph/contract";
import writeAdapter from "../../templates/lib/graph/adapter";
import writePrisma from "../../templates/lib/graph/prisma";
import writeSql from "../../templates/lib/graph/sql";
import writeRead from "../../templates/lib/graph/read";
import writeSearch from "../../templates/lib/graph/search";
import writeDisplay from "../../templates/lib/graph/display";
import writeRoute from "../../templates/api/graph/route";
import writeRouter from "../../templates/trpc/routers/graph";
import type { GraphDefinition } from "./validate";

export const GRAPH_CONFIG_FILE = "lib/graph/config.json";

export function hasGraphDialSupport(baseDir: string, api: ApiLayer): boolean {
  const file = (relativePath: string) => path.join(baseDir, relativePath);
  try {
    const contract = fs.readFileSync(file("lib/graph/contract.ts"), "utf8");
    const { dependencies } = JSON.parse(fs.readFileSync(file("package.json"), "utf8"));
    return contract.split(/\r?\n/).includes(DIAL_CONTRACT_MARKER)
      && fs.existsSync(file(api === "rest" ? "app/api/graph/route.ts" : "server/trpc/routers/graph.ts"))
      && fs.existsSync(file("components/routes/graph/dial.tsx"))
      && fs.existsSync(file("lib/graph/dial.ts"))
      && typeof dependencies?.["@xyflow/react"] === "string"
      && (!fs.readFileSync(file("components/routes/graph/dial.tsx"), "utf8").includes('from "sigma"')
        || (typeof dependencies?.sigma === "string" && typeof dependencies?.graphology === "string"));
  } catch {
    return false;
  }
}

export function generateGraphConfig(graphs: GraphDefinition[], baseDir = process.cwd()): void {
  const file = path.join(baseDir, GRAPH_CONFIG_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(graphs, null, 2) + "\n");
}

export function generateGraphApi(orm: "prisma" | "pure-sql", dialect: Triggers.Dialect, api: ApiLayer, baseDir = process.cwd()): void {
  const writers = {
    "lib/graph/contract.ts": writeContract,
    "lib/graph/adapter.ts": writeAdapter,
    "lib/graph/database.ts": () => orm === "prisma" ? writePrisma(dialect) : writeSql(dialect),
    "lib/graph/search.ts": () => writeSearch(dialect),
    "lib/graph/display.ts": () => writeDisplay(dialect),
    "lib/graph/read.ts": writeRead,
    ...(api === "rest" ? { "app/api/graph/route.ts": writeRoute } : { "server/trpc/routers/graph.ts": writeRouter }),
  };
  for (const [relative, write] of Object.entries(writers)) {
    const file = path.join(baseDir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, write().toString());
  }
}
