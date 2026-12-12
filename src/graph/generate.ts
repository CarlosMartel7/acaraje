import fs from "fs";
import path from "path";
import type { GraphDefinition } from "./validate";

export const GRAPH_CONFIG_FILE = "lib/graph/config.json";

export function generateGraphConfig(graphs: GraphDefinition[], baseDir = process.cwd()): void {
  const file = path.join(baseDir, GRAPH_CONFIG_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(graphs, null, 2) + "\n");
}
