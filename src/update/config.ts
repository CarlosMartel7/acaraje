import fs from "fs";
import path from "path";
import { SQL_DB_TYPES, SqlDatabaseType } from "../steps/sql-parser";
import { ApiLayer } from "../shared/api-layer";
import { DesignConfig, designConfigPath, readDesignConfig } from "../shared/design-config";

// Printed verbatim when the design contract is missing: update-schema can't know which routes the
// developer protected without it, so it refuses to guess.
export const MISSING_DESIGN_MESSAGE =
  "Please, run 'npx acaraje design --init' to generate a acaraje-design.json";

// Everything update-schema needs from acaraje-design.json, resolved once.
export type UpdateConfig = {
  design: DesignConfig;
  panelName: string;
  api: ApiLayer;
  orm: "prisma" | "pure-sql";
  sqlDialect?: SqlDatabaseType;
  // Absolute path of the schema file to parse (schema.prisma or schema.sql).
  schemaFile: string;
  protectedRoutes: string[];
};

export type UpdateConfigResult =
  | { ok: true; config: UpdateConfig }
  | { ok: false; reason: "missing"; message: string }
  | { ok: false; reason: "invalid"; message: string; issues: string[] };

export function loadUpdateConfig(baseDir: string = process.cwd()): UpdateConfigResult {
  if (!fs.existsSync(designConfigPath(baseDir))) {
    return { ok: false, reason: "missing", message: MISSING_DESIGN_MESSAGE };
  }

  const result = readDesignConfig(baseDir);
  if (!result.ok) {
    return {
      ok: false,
      reason: "invalid",
      message: `Cannot use acaraje-design.json:\n${result.issues.map((issue) => `  - ${issue}`).join("\n")}`,
      issues: result.issues,
    };
  }

  const design = result.config;
  const database = design.DATABASE.config;
  const schemaFileName = database.orm === "prisma" ? "schema.prisma" : "schema.sql";

  return {
    ok: true,
    config: {
      design,
      panelName: design.PANEL.config.name,
      api: design.PANEL.config.api,
      orm: database.orm,
      sqlDialect: database.orm === "pure-sql" ? SQL_DB_TYPES[database.provider] : undefined,
      // schemaPath is a project-relative folder such as "/prisma".
      schemaFile: path.join(baseDir, database.schemaPath, schemaFileName),
      protectedRoutes: design.PANEL.config.routes.protected,
    },
  };
}
