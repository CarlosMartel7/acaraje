import fs from "fs";
import path from "path";
import { readAcarajeConfig } from "./api-layer";
import { StorageSettings } from "./storage";
import {
  DEFAULT_PANEL_NAME,
  DEFAULT_SCHEMA_PATHS,
  DESIGN_FILE,
  DesignConfig,
  DesignConfigInput,
  SQL_PROVIDERS,
  designConfigPath,
  panelNameSchema,
  validateDesignConfig,
  writeDesignConfig,
} from "./design-config";

type SqlProvider = (typeof SQL_PROVIDERS)[number];

export const NO_PROTECTED_ROUTES_WARNING =
  `No routes are protected yet: \`acaraje update-schema\` may regenerate or remove any generated route. ` +
  `List the routes to keep under PANEL.config.routes.protected in ${DESIGN_FILE}.`;

export type DesignInitResult =
  | { ok: true; config: DesignConfig; file: string }
  | { ok: false; reason: string };

function exists(baseDir: string, ...segments: string[]): boolean {
  return fs.existsSync(path.join(baseDir, ...segments));
}

function readText(baseDir: string, ...segments: string[]): string | undefined {
  try {
    return fs.readFileSync(path.join(baseDir, ...segments), "utf-8");
  } catch {
    return undefined;
  }
}

// The project-relative folder ("/prisma") holding `fileName`: the default folder first, then any
// other top-level folder, in name order so the result never depends on directory listing order.
function findSchemaFolder(baseDir: string, fileName: string, preferred: string): string | undefined {
  if (exists(baseDir, preferred, fileName)) return preferred;
  const candidates = fs
    .readdirSync(baseDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "node_modules" && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort()
    .filter((dir) => exists(baseDir, dir, fileName));
  return candidates.length ? `/${candidates[0]}` : undefined;
}

// A generated project names its database client after its ORM (lib/prisma.ts or lib/db.ts); a
// project that hasn't been generated yet is recognized by the schema file it holds.
function detectOrm(baseDir: string): "prisma" | "pure-sql" | undefined {
  if (exists(baseDir, "lib", "prisma.ts")) return "prisma";
  if (exists(baseDir, "lib", "db.ts")) return "pure-sql";
  if (findSchemaFolder(baseDir, "schema.prisma", DEFAULT_SCHEMA_PATHS.prisma)) return "prisma";
  if (findSchemaFolder(baseDir, "schema.sql", DEFAULT_SCHEMA_PATHS["pure-sql"])) return "pure-sql";
  return undefined;
}

const isSqlProvider = (value: string | undefined): value is SqlProvider =>
  (SQL_PROVIDERS as readonly string[]).includes(value ?? "");

// The generated .env records the provider; lib/db.ts is built for it, so its Kysely dialect is the
// fallback when .env is missing (it is never committed).
function detectSqlProvider(baseDir: string): SqlProvider | undefined {
  const fromEnv = readText(baseDir, ".env")?.match(/^DATABASE_PROVIDER=(\w+)/m)?.[1];
  if (isSqlProvider(fromEnv)) return fromEnv;

  const dbClient = readText(baseDir, "lib", "db.ts") ?? "";
  if (dbClient.includes("PostgresDialect")) return "postgresql";
  if (dbClient.includes("MysqlDialect")) return "mysql";
  if (dbClient.includes("SqliteDialect")) return "sqlite";
  return undefined;
}

// The admin UI lives at app/<segment>/crud. Only the route segment survives generation, so it
// stands in for the panel name when it is itself a valid name.
function detectPanelName(baseDir: string): string {
  const appDir = path.join(baseDir, "app");
  if (!fs.existsSync(appDir)) return DEFAULT_PANEL_NAME;
  const segments = fs
    .readdirSync(appDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && exists(appDir, entry.name, "crud") && entry.name !== "api")
    .map((entry) => entry.name)
    .sort();
  const segment = segments[0];
  return segment && panelNameSchema.safeParse(segment).success ? segment : DEFAULT_PANEL_NAME;
}

// The generated lib/storage/config.ts names its provider and, for Vercel Blob, holds the store's
// access mode. .env is the fallback for projects whose storage code doesn't say.
function detectStorage(baseDir: string): StorageSettings {
  const config = readText(baseDir, "lib", "storage", "config.ts") ?? "";
  if (config.includes("getVercelBlobConfig")) {
    const access = config.match(/VERCEL_BLOB_ACCESS: Storage\.BlobAccess = "(private|public)"/)?.[1];
    return { provider: "vercel-blob", access: access === "public" ? "public" : "private" };
  }
  if (config.includes("getGcsConfig")) return { provider: "gcs" };
  if (config.includes("getMinioConfig")) return { provider: "minio" };

  const env = readText(baseDir, ".env") ?? "";
  if (/^BLOB_READ_WRITE_TOKEN=/m.test(env)) return { provider: "vercel-blob", access: "private" };
  return /^GCS_BUCKET=/m.test(env) ? { provider: "gcs" } : { provider: "minio" };
}

// Works out an initial design from the project on disk, without asking anything. Fails only when
// the schema itself can't be found, since a design file without a database section is invalid.
export function inspectProject(baseDir: string = process.cwd()): { ok: true; input: DesignConfigInput } | { ok: false; reason: string } {
  const orm = detectOrm(baseDir);
  if (!orm) {
    return {
      ok: false,
      reason: "Could not find a schema.prisma or schema.sql in this project, so no database section can be written.",
    };
  }

  const schemaFile = orm === "prisma" ? "schema.prisma" : "schema.sql";
  const schemaPath = findSchemaFolder(baseDir, schemaFile, DEFAULT_SCHEMA_PATHS[orm]) ?? DEFAULT_SCHEMA_PATHS[orm];

  let database: DesignConfigInput["DATABASE"]["config"];
  if (orm === "prisma") {
    database = { orm, schemaPath };
  } else {
    const provider = detectSqlProvider(baseDir);
    if (!provider) {
      return {
        ok: false,
        reason: "Could not tell which SQL database this project uses (no DATABASE_PROVIDER in .env and no lib/db.ts).",
      };
    }
    database = { orm, provider, schemaPath };
  }

  return {
    ok: true,
    input: {
      PANEL: {
        config: {
          name: detectPanelName(baseDir),
          api: readAcarajeConfig(baseDir).api,
          docker: exists(baseDir, "docker-compose.yml"),
          routes: { protected: [] },
        },
      },
      DATABASE: { config: database },
      STORAGE: { enable: true, config: detectStorage(baseDir) },
    },
  };
}

// The one setup question `acaraje design --init` asks; everything else is detected.
export const BETTER_AUTH_QUESTION =
  "Use Better Auth for panel sign-in? (No keeps a single admin account configured in .env)";

// The standard Better Auth section `acaraje design --init` writes when the developer opts in: email
// sign-in, Better Auth's model and field names, its default password hashing, and panel access for
// users whose `role` is "admin". Every value is written out so it can be edited to fit the schema.
export const STANDARD_BETTER_AUTH: DesignConfigInput["AUTH"] = {
  config: { mode: "better-auth", access: { field: "role", allowedValues: ["admin"] } },
};

export type DesignInitOptions = {
  // Write the standard Better Auth section instead of the environment-based sign-in.
  betterAuth?: boolean;
};

// `acaraje design --init`: write a valid acaraje-design.json with safe defaults. An existing file
// is never replaced, since it may hold the developer's protected routes and other decisions.
export function initDesignFile(baseDir: string = process.cwd(), options: DesignInitOptions = {}): DesignInitResult {
  const file = designConfigPath(baseDir);
  if (fs.existsSync(file)) {
    return {
      ok: false,
      reason: `${DESIGN_FILE} already exists at ${file}. It was left untouched so its configuration isn't lost.`,
    };
  }

  const inspected = inspectProject(baseDir);
  if (!inspected.ok) return inspected;

  const input: DesignConfigInput = {
    ...inspected.input,
    AUTH: options.betterAuth ? STANDARD_BETTER_AUTH : { config: { mode: "env" } },
  };
  const result = validateDesignConfig(input);
  // Every detected value comes from a closed set or is checked above, so this only fails on a bug.
  if (!result.ok) throw new Error(`Detected an invalid design:\n${result.issues.join("\n")}`);

  writeDesignConfig(result.config, baseDir);
  return { ok: true, config: result.config, file };
}
