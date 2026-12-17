import { generateGraphApi, generateGraphConfig } from "../graph/generate";
import { GraphDefinition, resolveGraphs } from "../graph/validate";
import * as p from "@clack/prompts";
import z from "zod";
import path from "path";
import { writeUserFields } from "../auth/user-fields";
import fs from "fs";
import writeDockerCompose from "../../templates/config/docker-compose.yml";
import { execFileSync, execSync } from "child_process";
import { prismaParser } from "../steps/prisma-parser";
import { sqlParser } from "../steps/sql-parser";
import { createFolderStructure } from "../steps/generate-folders";
import { generateCRUD } from "../steps/generate-crud";
import { generateStorage } from "../steps/generate-storage";
import { generateSeeder } from "../steps/generate-seeder";
import { generateRestOfApi } from "../steps/generate-rest-of-api";
import { generatePresets } from "../steps/generate-presets";
import { BetterAuthGeneration, generateAuth } from "../steps/generate-auth";
import { generateComponents } from "../steps/generate-components";
import { generateAgentGuidance } from "../steps/generate-agent-guidance";
import { generateFrontEnd } from "../steps/generate-front-end";
import { generateQuery } from "../steps/generate-query";
import { generateConfigFiles } from "../steps/generate-config-files";
import { generateTriggers } from "../steps/generate-triggers";
import { generateViews } from "../steps/generate-views";
import { RefreshResult, refreshParsedTriggers } from "../triggers/inspect";
import { generateSchemaMetadata } from "../steps/generate-metadata";
import { inspectCatalog } from "../metadata/inspect";
import { publishMetadataSet, readMetadataSet } from "../metadata/metadata-files";
import { synchronizeMetadata } from "../metadata/sync";
import {
  SQL_DB_TYPES,
  isBlank,
  orDefault,
  resolveDbProvider,
  buildInstallModePrompt,
  buildSchemaSourcePrompts,
  InstallModeAnswers,
  SchemaSourceAnswers,
} from "../shared/schema-prompts";
import { ApiLayer, writeAcarajeConfig } from "../shared/api-layer";
import { BlobAccess, StorageProvider, StorageSettings } from "../shared/storage";
import { importLedgerCollision } from "../shared/import-ledger";
import { ResolvedBetterAuth, validateBetterAuth } from "../auth/validate";
import { authModelNames, withoutAuthModels } from "../auth/panel-schema";
import { validateFieldMappings } from "../fields/validate";
import { AuthScriptResult, FoundationOptions, runAuthScript, writeBetterAuthFoundation } from "../auth/foundation";
import { adminLabel, askFirstAdmin } from "../auth/first-admin";
import {
  adminConflictMessage,
  adminCreationFailedMessage,
  databaseCheckFailedMessage,
  missingStructuresMessage,
  panelGenerationFailedMessage,
} from "../auth/messages";
import { betterAuthLoginField } from "../../templates/components/routes/login/login-form";
import { prismaInvocation, runCommand } from "../update/migration";
import { sanitizeProjectName } from "../steps/generate-folders";
import { loadCatalog } from "../registry/catalog";
import { ensureDependencies } from "../registry/install";
import { generateWhiteboard } from "../whiteboard/generate";
import {
  BetterAuthConfig,
  DESIGN_FILE,
  DesignConfig,
  DesignConfigInput,
  FieldMapping,
  isBetterAuth,
  readDesignConfig,
  validateDesignConfig,
  writeDesignConfig,
} from "../shared/design-config";

function installNodeModules(baseDir: string = process.cwd()): void {
  execSync("npm install", { cwd: baseDir, stdio: "inherit" });
}

function generatePrismaClient(baseDir: string = process.cwd()): void {
  execSync("npx prisma generate", { cwd: baseDir, stdio: "inherit" });
}

function pushPrismaDb(baseDir: string = process.cwd()): void {
  execSync("npx prisma db push", { cwd: baseDir, stdio: "inherit" });
}

// @clack/prompts' group() infers each field's type from its own callback, but a callback that
// reads a sibling's `results.*` breaks that inference and collapses it to `unknown`/`{}`.
// Annotate the resolved shape explicitly instead of fighting the inference.
// storage/api/docker are undefined when skipped (design-driven installation, or `--api`).
type RestOfPromptAnswers = {
  storage?: StorageProvider;
  // Only asked for Vercel Blob.
  blobAccess?: BlobAccess;
  api?: ApiLayer;
  docker?: boolean;
  username: string;
  password: string;
};

// Built lazily inside C() (not at module scope) — @clack/prompts' group() starts rendering
// interactive UI the instant it's called, and this module is imported unconditionally by
// src/index.ts, so constructing it at module scope used to kick off a live prompt session even
// for `--help` or an unrecognized command, before commander ever decided whether to run init.
// name/orm/prov/schemaPath are asked first via buildSchemaSourcePrompts() (shared with
// `acaraje update schema`); this covers everything init needs beyond that. `apiPreset` is the
// `--api` flag's value, if passed — the API layer prompt is skipped when it's set. With
// `fromDesign`, acaraje-design.json already answered storage/api/docker, so only the admin
// credentials (which never live in that file) are asked.
function buildPrompts({ apiPreset, fromDesign = false }: { apiPreset?: ApiLayer; fromDesign?: boolean }) {
  return p.group(
    {
      storage: () => {
        if (fromDesign) return;
        return p.select({
          message: "Select your storage",
          options: [
            { value: "minio", label: "MinIO (local/AWS-Integration)" },
            { value: "gcs", label: "Google Cloud Storage" },
            { value: "vercel-blob", label: "Vercel Blob" },
          ],
        });
      },

      // Private comes first and is the initial choice: a public store is always opted into.
      blobAccess: ({ results }) => {
        if (fromDesign || results.storage !== "vercel-blob") return;
        return p.select({
          message: "Who can open files in your Vercel Blob store?",
          initialValue: "private",
          options: [
            { value: "private", label: "Private", hint: "files are served only to signed-in admins" },
            { value: "public", label: "Public", hint: "anyone with a file's URL can open it" },
          ],
        });
      },

      // Returning undefined skips the prompt — `--api <layer>` was already passed, or the design
      // file answered it.
      api: () => {
        if (apiPreset || fromDesign) return;
        return p.select({
          message: "Select your API layer",
          options: [
            { value: "rest", label: "TanStack Query + REST routes" },
            { value: "trpc", label: "tRPC (on TanStack Query)" },
          ],
        });
      },

      docker: () => {
        if (fromDesign) return;
        return p.select({
          message:
            "Are you going to use Docker locally for your storage or database?",
          options: [
            { value: true, label: "Yes" },
            { value: false, label: "No" },
          ],
        });
      },

      username: () =>
        p.text({
          message: "Username",
          placeholder: "Default: admin",
          defaultValue: "admin",
          validate: (value) => {
            if (isBlank(value)) return;
            const result = z
              .string()
              .trim()
              .min(5, "Username cannot be less than 5 characters")
              .max(15, "Username cannot exceed 15 characters")
              .safeParse(value);
            if (!result.success) {
              return result.error.issues[0]?.message;
            }
          },
        }),

      password: () =>
        p.text({
          message: "Password",
          placeholder: "Default: password",
          defaultValue: "password",
          validate: (value) => {
            if (isBlank(value)) return;
            const result = z.string().trim().safeParse(value);
            if (!result.success) {
              return result.error.issues[0]?.message;
            }
          },
        }),
    },
    {
      onCancel: () => {
        p.cancel("Setup canceled");
        process.exit(1);
      },
    }
  );
}

export type InitOptions = {
  api?: ApiLayer;
};

// The developer chose the design-driven installation, so a missing or invalid file is fatal:
// report every problem at once and stop before anything is generated.
function loadDesignOrExit(): DesignConfig {
  const result = readDesignConfig();
  if (result.ok) return result.config;
  p.cancel(
    `Cannot use ${DESIGN_FILE}:\n${result.issues.map((issue) => `  - ${issue}`).join("\n")}`
  );
  process.exit(1);
}

// Better Auth runs on the developer's own models, so the design's mappings are checked against the
// schema before anything is generated, and every problem is listed at once.
function checkBetterAuthOrExit(
  auth: BetterAuthConfig,
  schema: PrismaSchema.ParsedSchema,
  database: DesignConfig["DATABASE"]["config"],
): ResolvedBetterAuth {
  const result = validateBetterAuth(auth, schema, database);
  if (result.ok) return result.resolved;
  p.cancel(
    `The Better Auth configuration in ${DESIGN_FILE} doesn't fit your schema:\n` +
      result.issues.map((issue) => `  - ${issue}`).join("\n"),
  );
  process.exit(1);
}

// Every mapped form field must fit the schema before anything is generated: the generated forms and
// write validation rely on it. All problems are listed at once.
function checkFieldMappingsOrExit(design: DesignConfig, schema: PrismaSchema.ParsedSchema): void {
  const database = design.DATABASE.config;
  const result = validateFieldMappings(design.FIELDS.config.mappings, schema, {
    orm: database.orm,
    provider: database.orm === "pure-sql" ? database.provider : schema.datasource?.provider,
    excludedModels: isBetterAuth(design) ? authModelNames(design.AUTH.config) : [],
  });
  if (result.ok) return;
  p.cancel(
    `The field mappings in ${DESIGN_FILE} don't fit your schema:\n` + result.issues.map((issue) => `  - ${issue}`).join("\n"),
  );
  process.exit(1);
}

// Installs the Better Auth foundation and checks the live database through it. Nothing is created
// or migrated: missing tables or columns stop init with the list of what to change.
function prepareBetterAuthOrExit(options: FoundationOptions, schemaFile: string): void {
  writeBetterAuthFoundation(options);
  installNodeModules();
  if (options.orm === "prisma") generatePrismaClientFor(schemaFile);

  const check = runAuthScript("check");
  if (check.ok) return;
  p.cancel("problems" in check ? missingStructuresMessage(check.problems, options.orm) : databaseCheckFailedMessage(scriptError(check)));
  process.exit(1);
}

// Asks for the first administrator and creates it through the panel's own Better Auth instance.
// The password goes to the script on stdin only. Any failure stops init before the panel exists.
export async function createFirstAdminOrExit(config: BetterAuthConfig, standalone = false): Promise<string> {
  const admin = await askFirstAdmin(config);
  const created = runAuthScript("create-admin", { input: JSON.stringify(admin) });
  if (created.ok) {
    const label = adminLabel(admin, config);
    p.log.success(standalone ? `Created administrator: ${label}` : `Created the first administrator: ${label}`);
    return label;
  }
  if (standalone) {
    p.cancel("conflicts" in created ? "Account already exists. Choose unused identifiers." : scriptError(created));
    process.exit(1);
  }
  p.cancel("conflicts" in created ? adminConflictMessage(created.conflicts) : adminCreationFailedMessage(scriptError(created)));
  process.exit(1);
}

function scriptError(result: AuthScriptResult): string {
  if (result.ok) return "";
  if ("error" in result) return result.error;
  if ("problems" in result) return result.problems.join("; ");
  return result.conflicts.join("; ");
}

// `prisma generate` for the schema the design names, not Prisma's default location.
function generatePrismaClientFor(schemaFile: string, baseDir: string = process.cwd()): void {
  const invocation = prismaInvocation(baseDir, ["generate", "--schema", path.relative(baseDir, schemaFile)]);
  if (!invocation) throw new Error("the Prisma CLI is not installed in this project's node_modules");
  const result = runCommand(invocation, { cwd: baseDir, inherit: true });
  if (result.exitCode !== 0) throw new Error(`\`${invocation.display}\` exited with code ${result.exitCode}`);
}

// Basic installation: turn the prompt answers into the same effective design a design-driven
// installation produces, so both paths generate (and record) the panel the same way.
async function askBasicDesign(apiPreset?: ApiLayer) {
  const { name, orm, prov, schemaPath } =
    (await buildSchemaSourcePrompts()) as SchemaSourceAnswers;
  const answers = (await buildPrompts({ apiPreset })) as RestOfPromptAnswers;

  const input: DesignConfigInput = {
    PANEL: {
      config: {
        name: orDefault(name, "Acaraje"),
        ...(answers.api ? { api: answers.api } : {}),
        docker: answers.docker ?? false,
      },
    },
    DATABASE: {
      config:
        orm === "prisma"
          ? { orm, schemaPath: orDefault(schemaPath, "/prisma") }
          : { orm, provider: prov!, schemaPath: orDefault(schemaPath, "/database") },
    },
    STORAGE: {
      enable: true,
      config: answers.storage === "vercel-blob"
        ? { provider: "vercel-blob", access: answers.blobAccess ?? "private" }
        : { provider: answers.storage ?? "minio" },
    },
  };

  // The prompts validate the same rules as the design schema, so this only fails on a bug.
  const result = validateDesignConfig(input);
  if (!result.ok) throw new Error(`Invalid installation answers:\n${result.issues.join("\n")}`);
  return { design: result.config, answers };
}

const C = async (opts: InitOptions = {}) => {
  p.intro("Create Acaraje Admin Panel");

  const { useDesignFile } = (await buildInstallModePrompt()) as InstallModeAnswers;

  let design: DesignConfig;
  // Undefined for a Better Auth design: the .env admin account it would ask for isn't used.
  let answers: RestOfPromptAnswers | undefined;
  if (useDesignFile === true) {
    design = loadDesignOrExit();
    if (!isBetterAuth(design)) {
      answers = (await buildPrompts({ apiPreset: opts.api, fromDesign: true })) as RestOfPromptAnswers;
    }
  } else {
    ({ design, answers } = await askBasicDesign(opts.api));
  }

  // A command-line flag beats the design file, which beats the default (see README).
  if (opts.api) {
    design = { ...design, PANEL: { config: { ...design.PANEL.config, api: opts.api } } };
  }

  const { name, api, docker } = design.PANEL.config;
  const database = design.DATABASE.config;
  const orm = database.orm;
  const prov = database.orm === "pure-sql" ? database.provider : undefined;
  const storageSettings = design.STORAGE.config;
  const storage = storageSettings.provider;
  const username = orDefault(answers?.username ?? "", "admin");
  const password = orDefault(answers?.password ?? "", "password");

  // schemaPath is a project-relative folder (e.g. "/prisma"), not a file path — join it with
  // cwd and the expected filename before handing it to the parsers, which just read whatever
  // path they're given.
  const schemaFileName = prov ? "schema.sql" : "schema.prisma";
  const resolvedSchemaPath = path.join(process.cwd(), database.schemaPath, schemaFileName);

  const schema = orm === "prisma"
    ? prismaParser(resolvedSchemaPath)
    : sqlParser(resolvedSchemaPath, SQL_DB_TYPES[prov!]);
  checkFieldMappingsOrExit(design, schema);
  const graphResult = resolveGraphs(design.GRAPH?.config.graphs ?? [], schema, orm, isBetterAuth(design) ? authModelNames(design.AUTH.config) : []);
  if (!graphResult.ok) {
    p.cancel(graphResult.issues.join("\n"));
    process.exit(1);
  }
  const graphs = graphResult.graphs;
  const fieldMappings = design.FIELDS.config.mappings;
  const ledgerCollision = importLedgerCollision(schema.models, orm);
  if (ledgerCollision) p.log.warn(`Data Import will be off in the panel. ${ledgerCollision}.`);

  if (!isBetterAuth(design)) {
    const provider = resolveDbProvider(orm, prov, schema);
    generatePanel({ name, schema, orm, api, storage: storageSettings, provider, fieldMappings, graphs });
    generateConfigFiles(name, provider, storage, docker, username, password, api);
    generateInitialWhiteboard(design);
    recordDesign(design, api);

    installNodeModules()
    if (orm === "prisma") {
      generatePrismaClient()
      pushPrismaDb()
    }
    syncSchemaMetadata(schema, schema, orm);
    reportTriggerInspection(refreshParsedTriggers(provider));

    p.outro(
      "Acaraje Admin is ready to be used. Read the documentation to see next steps: link"
    );
    return;
  }

  // Better Auth: check the design against the schema, then the database, then create the first
  // administrator, and only then generate the panel. Nothing creates or migrates a table.
  const resolved = checkBetterAuthOrExit(design.AUTH.config, schema, database);
  if (docker && !["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"].some(file => fs.existsSync(file))) {
    fs.writeFileSync("docker-compose.yml", writeDockerCompose(resolved.provider, storage).toString(), { flag: "wx" });
    if (resolved.provider !== "sqlite") {
      const start = await p.confirm({ message: "Start the local database with Docker Compose and wait for it to be ready?", initialValue: true });
      if (p.isCancel(start)) return;
      if (start) {
        const service = resolved.provider === "postgresql" ? "postgres" : "mysql";
        try {
          execFileSync("docker", ["compose", "-f", "docker-compose.yml", "up", "-d", "--wait", service], { stdio: "inherit" });
        } catch {
          p.cancel("Could not start the local database. Run docker compose up -d --wait, apply your schema and retry init.");
          process.exit(1);
        }
        p.log.info("Apply your schema in another terminal before continuing. The generated " + service + " database is acaraje_dev on localhost:" + (service === "postgres" ? "5433" : "3307") + ". Check DATABASE_URL if you already have a .env.");
        const ready = await p.confirm({ message: "Continue with the database check?" });
        if (ready !== true) return;
      }
    }
  }
  prepareBetterAuthOrExit({ resolved, orm, api, storage: { provider: storage, docker } }, resolvedSchemaPath);
  const { provision } = await p.group({
    provision: () => p.confirm({ message: "Create an administrator now? Skip to use existing accounts or run acaraje auth create-admin later.", initialValue: true }),
  }, { onCancel: () => { p.cancel("Setup canceled."); process.exit(1); } });
  const admin = provision === false ? undefined : await createFirstAdminOrExit(design.AUTH.config);

  // The mapped authentication models stay out of the generic panel. The validation above already
  // resolved all four, so this can't fail.
  const panel = withoutAuthModels(schema, resolved.config);
  if (!panel.ok) throw new Error(panel.issues.join("\n"));

  try {
    generatePanel({ name, schema: panel.schema, orm, api, storage: storageSettings, provider: resolved.provider, fieldMappings, graphs, betterAuth: { resolved, orm, panelName: name } });
    writeUserFields(process.cwd(), schema, resolved.config);
    generateConfigFiles(name, resolved.provider, storage, docker, "", "", api, process.cwd(), resolved);
    generateInitialWhiteboard(design);
    recordDesign(design, api);
    installNodeModules();
    if (orm === "prisma") generatePrismaClientFor(resolvedSchemaPath);
    syncSchemaMetadata(panel.schema, schema, orm);
  } catch (error) {
    // The administrator already exists in the database: say so, so a re-run isn't a surprise.
    p.cancel(admin ? panelGenerationFailedMessage(error instanceof Error ? error.message : String(error), admin) : String(error));
    process.exit(1);
  }
  reportTriggerInspection(refreshParsedTriggers(resolved.provider));

  p.outro(!admin ? "Panel ready. Use an existing administrator or run npx acaraje auth create-admin." : `Acaraje Admin is ready. Run \`npm run dev\` and sign in at /login as ${admin}.`);
};

type PanelOptions = {
  name: string;
  schema: PrismaSchema.ParsedSchema;
  orm: "prisma" | "pure-sql";
  api: ApiLayer;
  storage: StorageSettings;
  provider: Triggers.Dialect;
  fieldMappings: FieldMapping[];
  graphs: GraphDefinition[];
  betterAuth?: BetterAuthGeneration;
};

// Everything the panel is made of, apart from its config files.
function generatePanel({ name, schema, orm, api, storage, provider, fieldMappings, graphs, betterAuth }: PanelOptions): void {
  createFolderStructure(name, schema, api)

  generateCRUD(schema, orm, api, process.cwd(), fieldMappings)
  generateStorage(storage, api)
  generateSeeder(schema, api, process.cwd(), undefined, !!betterAuth)
  generateRestOfApi(api)
  generatePresets(api)
  generateAuth(process.cwd(), betterAuth)
  generateComponents(name, api, process.cwd(), betterAuth && { ...betterAuthLoginField(betterAuth.resolved.config.signIn.identifiers), registration: !!betterAuth.resolved.config.registration })
  generateFrontEnd(name)
  generateQuery(api)
  generateAgentGuidance()
  generateSchemaMetadata(schema, orm)
  generateTriggers(name, provider, orm)
  generateViews(name, api, orm)
  generateGraphConfig(graphs)
  generateGraphApi(orm, provider, api)
}

// The trigger catalog is read once the project can reach its database. A failure doesn't stop
// init: the panel says the triggers are unavailable until a later inspection succeeds.
function reportTriggerInspection(result: RefreshResult): void {
  if (result.ok) {
    const count = result.catalog.triggers.length;
    p.log.success(`Read ${count} installed trigger${count === 1 ? "" : "s"} from the database catalog.`);
    return;
  }
  const kept = result.kept.status === "verified"
    ? `the panel keeps the triggers verified at ${result.kept.inspectedAt}`
    : "the panel shows them as unavailable";
  p.log.warn(`Couldn't read the database's triggers, so ${kept}:\n${result.error}`);
}

// Once the project can reach its database (dependencies installed, Prisma schema pushed), reads the
// catalog and publishes the verified metadata set. Without catalog access the panel keeps the
// declarations as unverified and routines unavailable; update-schema verifies them later.
function syncSchemaMetadata(schema: PrismaSchema.ParsedSchema, fullSchema: PrismaSchema.ParsedSchema, orm: "prisma" | "pure-sql"): void {
  const sync = synchronizeMetadata(
    { orm, schema, fullSchema },
    { inspect: (dialect) => inspectCatalog(dialect), previous: readMetadataSet() },
  );
  if (!sync.ok) {
    p.log.warn(sync.message);
    return;
  }
  const published = publishMetadataSet(schema, sync.set);
  if (!published.ok) p.log.warn(`The schema metadata couldn't be updated: ${published.message}.`);
  else if (sync.verified) p.log.info("Schema metadata verified against the database catalog.");
  else {
    p.log.warn(
      `${sync.warning}\nModels and Relations show the schema's declarations as unverified, and Functions & Procedures stay unavailable ` +
        "until `npx acaraje update-schema` reads the catalog.",
    );
  }
}

// PANEL.config.whiteboard: the development-only Whiteboard, with the chart dependencies its
// previews need. Runs after package.json is written and before `npm install`.
function generateInitialWhiteboard(design: DesignConfig, baseDir: string = process.cwd()): void {
  if (!design.PANEL.config.whiteboard) return;
  const instance = generateWhiteboard(baseDir, sanitizeProjectName(design.PANEL.config.name), loadCatalog());
  const dependencies = ensureDependencies(baseDir, instance.dependencies);
  if (!dependencies.ok) throw new Error(dependencies.reason);
  p.log.info(`Whiteboard generated: open ${instance.route} while \`npm run dev\` runs. It is not available in production builds.`);
}

// Both installation modes record the effective design; acaraje.config.json stays for
// `acaraje update schema` and projects generated by earlier versions.
function recordDesign(design: DesignConfig, api: ApiLayer): void {
  writeDesignConfig(design)
  writeAcarajeConfig({ api })
}

export default C;
