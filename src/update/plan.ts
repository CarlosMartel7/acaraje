import fs from "fs";
import path from "path";
import { prismaParser } from "../steps/prisma-parser";
import { sqlParser } from "../steps/sql-parser";
import { panelSchema } from "../auth/panel-schema";
import { UpdateConfig } from "./config";
import { readGeneratedSchema } from "./generated-state";
import { RoutePlan, planRoutes } from "./routes";
import { ChangeSet, diffSchemas } from "./schema-diff";

// Everything an update-schema run decides before touching anything: what changed in the schema,
// and what that means for each generated route once protection rules are applied. Always computed
// from the current project state (never from a saved report), so it can't go stale.
export type UpdatePlan = {
  previousSchema: PrismaSchema.ParsedSchema;
  currentSchema: PrismaSchema.ParsedSchema;
  changeSet: ChangeSet;
  routes: RoutePlan;
};

export type UpdatePlanResult = { ok: true; plan: UpdatePlan } | { ok: false; message: string };

export function parseCurrentSchema(config: UpdateConfig): PrismaSchema.ParsedSchema {
  return config.orm === "prisma" ? prismaParser(config.schemaFile) : sqlParser(config.schemaFile, config.sqlDialect!);
}

// The current schema as the generic panel sees it: in a Better Auth panel, without the mapped
// authentication models (see src/auth/panel-schema.ts), exactly as init generated it.

export function buildUpdatePlan(config: UpdateConfig, baseDir: string = process.cwd()): UpdatePlanResult {
  if (!fs.existsSync(config.schemaFile)) {
    return { ok: false, message: `The schema file ${config.schemaFile} was not found (DATABASE.config.schemaPath in acaraje-design.json).` };
  }

  const generated = readGeneratedSchema(baseDir);
  if (!generated.ok) return { ok: false, message: generated.message };

  const panel = panelSchema(parseCurrentSchema(config), config.design);
  if (!panel.ok) {
    return {
      ok: false,
      message:
        "The Better Auth models in acaraje-design.json don't match the schema, so they can't be kept out of the panel:\n" +
        panel.issues.map((issue) => `  - ${issue}`).join("\n") +
        "\nUpdate AUTH.config.models to the schema's names. Nothing was changed.",
    };
  }
  const currentSchema = panel.schema;
  const changeSet = diffSchemas(generated.schema, currentSchema);
  const routes = planRoutes({
    changeSet,
    previousModels: generated.schema.models.map((model) => model.name),
    currentModels: currentSchema.models.map((model) => model.name),
    protectedRoutes: config.protectedRoutes,
    api: config.api,
    exists: (relativePath) => fs.existsSync(path.join(baseDir, relativePath)),
  });

  return { ok: true, plan: { previousSchema: generated.schema, currentSchema, changeSet, routes } };
}
