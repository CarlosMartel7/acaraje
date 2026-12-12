import fs from "fs";
import os from "os";
import path from "path";

import { createFolderStructure } from "../../src/steps/generate-folders";
import { generateCRUD } from "../../src/steps/generate-crud";
import { generateSeeder } from "../../src/steps/generate-seeder";
import { generateAuth } from "../../src/steps/generate-auth";
import { generateTriggers } from "../../src/steps/generate-triggers";
import { prismaParser } from "../../src/steps/prisma-parser";
import { SQL_DB_TYPES, sqlParser } from "../../src/steps/sql-parser";
import { ApiLayer } from "../../src/shared/api-layer";
import { validateDesignConfig } from "../../src/shared/design-config";

export const SAMPLE_DBS = path.join(__dirname, "..", "sampleDBs");

export type ProjectOptions = {
  orm: "prisma" | "pure-sql";
  api?: ApiLayer;
  // Schema text the panel is generated from; defaults to the matching tests/sampleDBs fixture.
  schema?: string;
  protectedRoutes?: string[];
  // Leave acaraje-design.json out, as in a project generated before it existed.
  withoutDesign?: boolean;
  // A pure-SQL project's database; SQLite unless given.
  provider?: "sqlite" | "postgresql" | "mysql";
  // FIELDS.config.mappings, as a developer writes them in acaraje-design.json.
  fieldMappings?: unknown[];
};

const tmpDirs: string[] = [];

export function cleanupProjects(): void {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

export function sampleSchema(orm: "prisma" | "pure-sql"): string {
  const file = orm === "prisma" ? "schema.prisma" : "schema.sqlite.sql";
  return fs.readFileSync(path.join(SAMPLE_DBS, file), "utf-8");
}

export function schemaFile(dir: string, orm: "prisma" | "pure-sql"): string {
  return orm === "prisma" ? path.join(dir, "prisma", "schema.prisma") : path.join(dir, "database", "schema.sql");
}

function parse(dir: string, orm: "prisma" | "pure-sql", provider: "sqlite" | "postgresql" | "mysql" = "sqlite") {
  return orm === "prisma" ? prismaParser(schemaFile(dir, orm)) : sqlParser(schemaFile(dir, orm), SQL_DB_TYPES[provider]);
}

/**
 * A panel as `acaraje init` leaves it, limited to the schema-dependent output update-schema
 * manages (folders, CRUD and export routes, seeder and lib/parsed-schema.ts), plus its
 * acaraje-design.json and the lib/auth session helpers the export route checks with.
 * Pure-SQL projects use SQLite unless options.provider names another database.
 */
export function generatedProject(options: ProjectOptions): string {
  const { orm, api = "rest", protectedRoutes = [] } = options;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-project-"));
  tmpDirs.push(dir);

  writeSchema(dir, orm, options.schema ?? sampleSchema(orm));
  const schema = parse(dir, orm, options.provider);
  createFolderStructure("Acaraje", schema, api, dir);
  generateCRUD(schema, orm, api, dir, resolvedFieldMappings(orm, options));
  generateSeeder(schema, api, dir);
  generateAuth(dir);
  // Like init: the generated Audit Logs code reads the trigger catalog through lib/triggers/read.ts.
  const datasource = schema.datasource?.provider;
  const dialect = orm === "prisma" && (datasource === "postgresql" || datasource === "mysql" || datasource === "sqlite") ? datasource : (options.provider ?? "sqlite");
  generateTriggers("Acaraje", dialect, orm, dir);

  // `npm install` would put the project's own Prisma CLI here; update-schema runs that one.
  if (orm === "prisma") installFakePrismaCli(dir);

  if (!options.withoutDesign) {
    const database = orm === "prisma" ? { orm } : { orm, provider: options.provider ?? "sqlite" };
    writeJson(dir, "acaraje-design.json", {
      PANEL: { config: { name: "Acaraje", api, docker: false, routes: { protected: protectedRoutes } } },
      DATABASE: { config: database },
      STORAGE: { enable: true, config: { provider: "minio" } },
      ...(options.fieldMappings ? { FIELDS: { config: { mappings: options.fieldMappings } } } : {}),
    });
  }
  return dir;
}

// The mappings with their defaults filled in, as init hands them to the generator.
function resolvedFieldMappings(orm: "prisma" | "pure-sql", options: ProjectOptions) {
  if (!options.fieldMappings) return [];
  const database = orm === "prisma" ? { orm } : { orm, provider: options.provider ?? "sqlite" };
  const result = validateDesignConfig({ DATABASE: { config: database }, FIELDS: { config: { mappings: options.fieldMappings } } });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  return result.config.FIELDS.config.mappings;
}

// A stand-in for node_modules/prisma: just enough for update-schema to find its CLI entry point.
// The tests mock child_process, so it never actually runs.
export function installFakePrismaCli(dir: string): void {
  const pkgDir = path.join(dir, "node_modules", "prisma");
  fs.mkdirSync(path.join(pkgDir, "build"), { recursive: true });
  fs.writeFileSync(path.join(pkgDir, "package.json"), JSON.stringify({ name: "prisma", bin: { prisma: "build/index.js" } }));
  fs.writeFileSync(path.join(pkgDir, "build", "index.js"), "");
}

// The path update-schema runs the fake Prisma CLI through.
export function prismaCliPath(dir: string): string {
  return path.join(dir, "node_modules", "prisma", "build", "index.js");
}

export function writeSchema(dir: string, orm: "prisma" | "pure-sql", text: string): void {
  const file = schemaFile(dir, orm);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

export function writeJson(dir: string, file: string, value: unknown): void {
  fs.writeFileSync(path.join(dir, file), JSON.stringify(value, null, 2) + "\n");
}

export function read(dir: string, ...segments: string[]): string {
  return fs.readFileSync(path.join(dir, ...segments), "utf-8");
}

export function exists(dir: string, ...segments: string[]): boolean {
  return fs.existsSync(path.join(dir, ...segments));
}

// Every file under `dir` (relative path -> content), for asserting a run changed nothing.
export function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else files[path.relative(dir, full)] = fs.readFileSync(full, "utf-8");
    }
  };
  walk(dir);
  return files;
}
