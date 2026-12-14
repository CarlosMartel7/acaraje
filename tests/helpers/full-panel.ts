import fs from "fs";
import path from "path";

import { ApiLayer } from "../../src/shared/api-layer";

const ROOT = path.join(__dirname, "..", "..");

export const SAMPLE_SQL = fs.readFileSync(path.join(ROOT, "tests", "sampleDBs", "schema.sqlite.sql"), "utf-8");

// Generates a complete panel in `dir` the way `acaraje init` does, without prompts or `npm install`.
export function generatePanel(dir: string, api: ApiLayer): void {
  const step = (name: string) => require(path.join(ROOT, "src", "steps", name));
  const shared = (name: string) => require(path.join(ROOT, "src", "shared", name));

  fs.mkdirSync(path.join(dir, "database"), { recursive: true });
  fs.writeFileSync(path.join(dir, "database", "schema.sql"), SAMPLE_SQL);
  const schema = step("sql-parser").sqlParser(path.join(dir, "database", "schema.sql"), "Sqlite");

  step("generate-folders").createFolderStructure("Acaraje", schema, api, dir);
  step("generate-crud").generateCRUD(schema, "pure-sql", api, dir);
  step("generate-storage").generateStorage({ provider: "minio" }, api, dir);
  step("generate-seeder").generateSeeder(schema, api, dir);
  step("generate-rest-of-api").generateRestOfApi(api, dir);
  step("generate-presets").generatePresets(api, dir);
  // The catalog script and the lib/parsed-routines.ts the panel compiles against until the first catalog read.
  step("generate-metadata").generateSchemaMetadata(schema, "pure-sql", dir);
  step("generate-auth").generateAuth(dir);
  step("generate-components").generateComponents("Acaraje", api, dir);
  step("generate-front-end").generateFrontEnd("Acaraje", dir);
  step("generate-query").generateQuery(api, dir);
  step("generate-triggers").generateTriggers("Acaraje", "sqlite", "pure-sql", dir);
  step("generate-views").generateViews("Acaraje", api, "pure-sql", dir);
  const graph = require(path.join(ROOT, "src", "graph", "generate"));
  graph.generateGraphConfig([], dir);
  graph.generateGraphApi("pure-sql", "sqlite", api, dir);
  step("generate-config-files").generateConfigFiles("Acaraje", "sqlite", "minio", false, "admin", "password", api, dir);

  const design = shared("design-config").validateDesignConfig({
    PANEL: { config: { name: "Acaraje", api } },
    DATABASE: { config: { orm: "pure-sql", provider: "sqlite" } },
  });
  if (!design.ok) throw new Error(design.issues.join("\n"));
  shared("design-config").writeDesignConfig(design.config, dir);
  shared("api-layer").writeAcarajeConfig({ api }, dir);
}

