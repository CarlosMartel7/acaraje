import * as p from "@clack/prompts";
import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { prismaParser } from "../steps/prisma-parser";
import { sqlParser } from "../steps/sql-parser";
import { createFolderStructure } from "../steps/generate-folders";
import { generateCRUD } from "../steps/generate-crud";
import { generateSeeder } from "../steps/generate-seeder";
import { UpdateConfig, loadUpdateConfig } from "../update/config";
import { UpdatePlan, buildUpdatePlan } from "../update/plan";
import { DRY_RUN_FILE, buildImpactReport } from "../update/report";

function generatePrismaClient(baseDir: string = process.cwd()): void {
  execSync("npx prisma generate", { cwd: baseDir, stdio: "inherit" });
}

// acaraje-design.json is the update contract: without it there is no way to know which routes the
// developer protected, so the update stops before reading anything else.
function loadConfigOrExit(): UpdateConfig {
  const result = loadUpdateConfig();
  if (result.ok) return result.config;
  p.cancel(result.message);
  process.exit(1);
}

function planOrExit(config: UpdateConfig): UpdatePlan {
  const result = buildUpdatePlan(config);
  if (result.ok) return result.plan;
  p.cancel(result.message);
  process.exit(1);
}

// `--dry-run`: compute the complete impact and write it to dry-run.txt for the developer to
// review. Nothing else changes — no generated file, and not the database.
function dryRun(config: UpdateConfig): void {
  const plan = planOrExit(config);
  const report = buildImpactReport(config, plan);
  fs.writeFileSync(path.join(process.cwd(), DRY_RUN_FILE), report.full);

  p.note(report.summary, "Dry run");
  p.outro(`Full report written to ${DRY_RUN_FILE}. No files or database changes were made.`);
}

export type UpdateSchemaOptions = { dryRun?: boolean };

const C = async (opts: UpdateSchemaOptions = {}) => {
  p.intro(opts.dryRun ? "Update Acaraje Schema (dry run)" : "Update Acaraje Schema");

  const config = loadConfigOrExit();
  if (opts.dryRun) return dryRun(config);

  const { panelName, orm, api, schemaFile, sqlDialect, protectedRoutes } = config;

  if (protectedRoutes.length) {
    p.log.info(`Protected routes: ${protectedRoutes.join(", ")}`);
  } else {
    p.log.warn("No routes are protected in acaraje-design.json.");
  }

  const schema = orm === "prisma" ? prismaParser(schemaFile) : sqlParser(schemaFile, sqlDialect!);

  // Only re-run the generators whose output actually depends on the schema's contents — folder
  // skeletons (models added/removed), the per-model CRUD API routes, and the seeder (which bakes
  // the parsed schema into lib/parsed-schema.ts). Storage, auth, components, front-end pages, and
  // config files (.env, docker-compose.yml, package.json) don't read from `schema`, so they're
  // left untouched here — re-running them would risk clobbering credentials already in place.
  createFolderStructure(panelName, schema, api);
  generateCRUD(schema, orm, api);
  generateSeeder(schema, api);

  // Regenerating the Prisma client from the updated schema is safe (it doesn't touch the actual
  // database) — unlike `prisma db push`, which can alter or drop real data, so that's left for
  // the user to run deliberately.
  if (orm === "prisma") {
    generatePrismaClient();
  }

  p.outro(
    orm === "prisma"
      ? "Schema updated. Prisma client regenerated — run `npx prisma db push` yourself if your database needs to catch up."
      : "Schema updated."
  );
};

export default C;
