import { GraphDefinition, resolveGraphs } from "../graph/validate";
import { hasGraphDialSupport } from "../graph/generate";
import fs from "fs";
import path from "path";
import { prismaParser } from "../steps/prisma-parser";
import { sqlParser } from "../steps/sql-parser";
import { authModelNames, panelSchema } from "../auth/panel-schema";
import { validateFieldMappings } from "../fields/validate";
import { ResolvedBetterAuth, validateBetterAuth } from "../auth/validate";
import { AUTH_FINGERPRINT_FILE, AUTH_FINGERPRINT_PREFIX, authFingerprint, readAuthFingerprint } from "../auth/fingerprint";
import { isBetterAuth } from "../shared/design-config";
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
  // The whole parsed source schema, before Better Auth's models are left out of currentSchema.
  parsedSchema: PrismaSchema.ParsedSchema;
  changeSet: ChangeSet;
  routes: RoutePlan;
  graphs: GraphDefinition[];
};

export type UpdatePlanResult = { ok: true; plan: UpdatePlan } | { ok: false; message: string };

export function parseCurrentSchema(config: UpdateConfig): PrismaSchema.ParsedSchema {
  return config.orm === "prisma" ? prismaParser(config.schemaFile) : sqlParser(config.schemaFile, config.sqlDialect!);
}

/** The panel's database: the design's SQL provider, or the Prisma schema's datasource provider. */
export function panelDialect(config: UpdateConfig, schema: PrismaSchema.ParsedSchema = parseCurrentSchema(config)): Triggers.Dialect {
  const database = config.design.DATABASE.config;
  if (database.orm === "pure-sql") return database.provider;
  const provider = schema.datasource?.provider;
  if (provider === "postgresql" || provider === "mysql" || provider === "sqlite") return provider;
  throw new Error(`Unsupported datasource provider "${provider}" in schema.prisma: expected postgresql, mysql or sqlite`);
}

// A Better Auth panel signs in through lib/auth/better-auth.ts, which init generated for the mapped
// models and fields. There is no supported way to update it yet, so a schema that no longer fits
// the mapping (a renamed, removed or retyped mapped field or model) stops the update before any
// question or migration: migrating the database would leave sign-in on the old columns.
function betterAuthIssues(config: UpdateConfig, schema: PrismaSchema.ParsedSchema): { issues: string[]; resolved?: ResolvedBetterAuth } {
  if (!isBetterAuth(config.design)) return { issues: [] };
  const result = validateBetterAuth(config.design.AUTH.config, schema, config.design.DATABASE.config);
  return result.ok ? { issues: [], resolved: result.resolved } : { issues: result.issues };
}

// The design and the schema can also move together (a renamed column with AUTH.config updated to
// match): they still agree, but the generated sign-in doesn't. lib/auth/better-auth.ts records the
// settings it was generated for (src/auth/fingerprint.ts); anything else stops the update.
function staleSignInMessage(config: UpdateConfig, resolved: ResolvedBetterAuth, baseDir: string): string | undefined {
  const recorded = readAuthFingerprint(baseDir);
  const expected = authFingerprint(resolved, config.orm);
  if (recorded === expected) return undefined;
  const problem = recorded
    ? `The panel's sign-in (${AUTH_FINGERPRINT_FILE}) was generated for different Better Auth settings than ` +
      "AUTH.config in acaraje-design.json and the schema now describe."
    : `${AUTH_FINGERPRINT_FILE} doesn't record the Better Auth settings it was generated for (its ` +
      `"${AUTH_FINGERPRINT_PREFIX.trim()}" line is missing), so update-schema can't tell whether it still fits.`;
  return (
    `${problem}\nupdate-schema can't regenerate the sign-in yet. Revert the changes to AUTH.config and to the ` +
    "Better Auth models and fields, then run the update again. Nothing was changed and no migration ran."
  );
}

// FIELDS.config.mappings must still fit the schema: a mapped field that was removed, renamed or
// retyped would leave the forms and write validation pointing at a value the column can't hold.
function fieldMappingIssues(config: UpdateConfig, schema: PrismaSchema.ParsedSchema): string[] {
  const database = config.design.DATABASE.config;
  const result = validateFieldMappings(config.design.FIELDS.config.mappings, schema, {
    orm: config.orm,
    provider: database.orm === "pure-sql" ? database.provider : schema.datasource?.provider,
    excludedModels: isBetterAuth(config.design) ? authModelNames(config.design.AUTH.config) : [],
  });
  return result.ok ? [] : result.issues;
}

// The current schema as the generic panel sees it: in a Better Auth panel, without the mapped
// authentication models (see src/auth/panel-schema.ts), exactly as init generated it.

export function buildUpdatePlan(config: UpdateConfig, baseDir: string = process.cwd()): UpdatePlanResult {
  if (!fs.existsSync(config.schemaFile)) {
    return { ok: false, message: `The schema file ${config.schemaFile} was not found (DATABASE.config.schemaPath in acaraje-design.json).` };
  }

  const generated = readGeneratedSchema(baseDir);
  if (!generated.ok) return { ok: false, message: generated.message };

  const parsed = parseCurrentSchema(config);
  const { issues: authIssues, resolved } = betterAuthIssues(config, parsed);
  if (authIssues.length) {
    return {
      ok: false,
      message:
        "The schema no longer matches the Better Auth configuration in acaraje-design.json:\n" +
        authIssues.map((issue) => `  - ${issue}`).join("\n") +
        "\nThe panel's sign-in (lib/auth/better-auth.ts) was generated for the mapped models and fields, and " +
        "update-schema can't update it yet. Revert the change to those models and fields, then run the update " +
        "again. Nothing was changed and no migration ran.",
    };
  }
  const stale = resolved && staleSignInMessage(config, resolved, baseDir);
  if (stale) return { ok: false, message: stale };
  const panel = panelSchema(parsed, config.design);
  // Every mapped model resolved above, so this only fails on a bug.
  if (!panel.ok) return { ok: false, message: panel.issues.join("\n") };
  const currentSchema = panel.schema;
  const fieldIssues = fieldMappingIssues(config, parsed);
  if (fieldIssues.length) {
    return {
      ok: false,
      message:
        "The schema no longer fits the field mappings in acaraje-design.json:\n" +
        fieldIssues.map((issue) => `  - ${issue}`).join("\n") +
        "\nUpdate or remove those entries under FIELDS.config.mappings (or revert the schema change), then run the " +
        "update again. Nothing was changed and no migration ran.",
    };
  }
  const graphResult = resolveGraphs(config.design.GRAPH?.config.graphs ?? [], currentSchema, config.orm);
  if (!graphResult.ok) return { ok: false, message: graphResult.issues.join("\n") + "\nNothing was changed and no migration ran." };
  if (graphResult.graphs.some((graph) => graph.dial?.enabled) && !hasGraphDialSupport(baseDir, config.api)) {
    return {
      ok: false,
      message: "This panel does not have the Graph files and dependencies needed for Dial. " +
        "Generate a panel with the current Acaraje version, or follow the Graph / Tree Editor upgrade steps in the README. " +
        "To keep using Tree, disable Dial in acaraje-design.json before running update-schema again. Nothing was changed and no migration ran.",
    };
  }
  const changeSet = diffSchemas(generated.schema, currentSchema);
  const routes = planRoutes({
    changeSet,
    previousModels: generated.schema.models.map((model) => model.name),
    currentModels: currentSchema.models.map((model) => model.name),
    protectedRoutes: config.protectedRoutes,
    api: config.api,
    exists: (relativePath) => fs.existsSync(path.join(baseDir, relativePath)),
  });

  return { ok: true, plan: { previousSchema: generated.schema, currentSchema, parsedSchema: parsed, changeSet, routes, graphs: graphResult.graphs } };
}
