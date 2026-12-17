import { graphSection } from "../graph/design";
import fs from "fs";
import path from "path";
import z from "zod";
import { API_LAYERS } from "./api-layer";
import { BLOB_ACCESS_MODES, STORAGE_PROVIDERS, StorageSettings } from "./storage";

export { STORAGE_PROVIDERS } from "./storage";

// acaraje-design.json describes an installation: what `acaraje init` generates and how, and what
// `acaraje update-schema` must leave alone. It is read by the CLI, never by the generated panel at
// runtime.
//
// Shape rules (v1):
// - Top-level keys are UPPERCASE sections. Unknown sections and unknown keys are rejected, so a
//   typo fails loudly instead of being silently ignored.
// - Core sections (PANEL, DATABASE, AUTH, FIELDS) always apply, so they only carry `config`.
// - Feature sections carry `enable` and, where the feature owns a database table, `table` at the
//   top level; every other option lives under `config`.
// - Secrets (admin credentials, storage keys, database URLs) never go in this file — they stay in
//   the generated `.env`.
export const DESIGN_FILE = "acaraje-design.json";

export const ORMS = ["prisma", "pure-sql"] as const;
export const SQL_PROVIDERS = ["postgresql", "mysql", "sqlite"] as const;

export const DEFAULT_PANEL_NAME = "Acaraje";
export const DEFAULT_SCHEMA_PATHS = { prisma: "/prisma", "pure-sql": "/database" } as const;

// The route segment the admin UI is mounted under (app/<segment>/...): lowercase letters and
// digits joined by single hyphens, e.g. "My Cool Panel!" -> "my-cool-panel". Empty when the name
// has no letters or digits at all.
export function panelRouteSegment(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// The one panel-name rule, shared by the "Panel name" prompt and acaraje-design.json so both
// installation modes accept exactly the same names — and only names the generator can mount.
export const panelNameSchema = z
  .string()
  .trim()
  .min(1, "Panel name cannot be empty")
  .max(15, "Panel name cannot exceed 15 characters")
  // An empty name is already reported by min(1) above; don't pile a second message onto it.
  .refine(
    (name) => name === "" || panelRouteSegment(name) !== "",
    "Panel name must contain at least one letter or digit",
  );

// Mirrors the "Where is your schema located?" prompt: a project-relative folder such as "/prisma".
const schemaPath = z.string().trim().startsWith("/", "Schema folder should start with '/'");

// A generated route, named by its stable generator identifier rather than a filesystem path: a
// model's name (every route generated for it, e.g. "Product") or one of its sub-routes
// ("Product/[id]", "Product/options"); update-schema maps each identifier to the files generated
// for it.
const routeIdentifier = z
  .string()
  .trim()
  .min(1, "Route identifier cannot be empty")
  .refine((id) => !id.startsWith("/") && !id.includes("\\"), "Use a route identifier such as \"Product\", not a path");

// Routes `acaraje update-schema` must never overwrite, modify or delete. Empty by default: until
// the developer lists a route here, every generated route is Acaraje's to regenerate or remove.
const routesConfig = z
  .strictObject({
    protected: z
      .array(routeIdentifier)
      .default([])
      .refine((ids) => new Set(ids).size === ids.length, "Protected routes must not repeat"),
  })
  .prefault({});

const panelSection = z.strictObject({
  config: z
    .strictObject({
      name: panelNameSchema.default(DEFAULT_PANEL_NAME),
      api: z.enum(API_LAYERS).default("rest"),
      docker: z.boolean().default(false),
      // Generate a development-only Whiteboard at app/<panel>/whiteboard/ on `acaraje init`.
      // `acaraje whiteboard add` adds one to an existing panel whatever this says.
      whiteboard: z.boolean().default(false),
      routes: routesConfig,
    })
    .prefault({}),
});

// Prisma reads its provider from the schema's datasource block, so `provider` only exists (and is
// required) in pure-sql mode — the discriminated union rejects it under prisma.
const databaseConfig = z.discriminatedUnion("orm", [
  z.strictObject({
    orm: z.literal("prisma"),
    schemaPath: schemaPath.default(DEFAULT_SCHEMA_PATHS.prisma),
  }),
  z.strictObject({
    orm: z.literal("pure-sql"),
    provider: z.enum(SQL_PROVIDERS),
    schemaPath: schemaPath.default(DEFAULT_SCHEMA_PATHS["pure-sql"]),
  }),
]);

const databaseSection = z.strictObject({ config: databaseConfig });

// `access` only exists for Vercel Blob, whose stores are private or public. It defaults to private,
// so a public store is always an explicit choice; the other providers reject it.
const storageConfig = z
  .strictObject({
    provider: z.enum(STORAGE_PROVIDERS).default("minio"),
    access: z.enum(BLOB_ACCESS_MODES).optional(),
  })
  .superRefine((config, ctx) => {
    if (config.access !== undefined && config.provider !== "vercel-blob") {
      ctx.addIssue({ code: "custom", path: ["access"], message: 'only applies to the "vercel-blob" provider' });
    }
  })
  .transform((config): StorageSettings =>
    config.provider === "vercel-blob"
      ? { provider: config.provider, access: config.access ?? "private" }
      : { provider: config.provider },
  )
  .prefault({});

// Every generated panel ships a file browser today, so storage can't be switched off yet; the
// `enable` flag is still part of the section so the shape doesn't change once it can be. An
// omitted `enable` defaults to true, whether the section is omitted entirely or only partly
// written (e.g. just a provider); an explicit `false` is rejected.
const storageSection = z.strictObject({
  enable: z
    .literal(true, {
      error: "must be true: every generated panel currently includes storage",
    })
    .default(true),
  config: storageConfig,
});

// How the panel signs people in. Every panel has sign-in, so AUTH is a core section with only a
// `config`. "env" is the single account configured in the generated .env; "better-auth" (opt-in)
// signs in accounts stored in the project's own tables through Better Auth.
export const SIGN_IN_IDENTIFIERS = ["email", "username"] as const;
// Password hashing Better Auth can verify without custom code. scrypt is Better Auth's default.
export const PASSWORD_HASH_ALGORITHMS = ["scrypt"] as const;

export type SignInIdentifier = (typeof SIGN_IN_IDENTIFIERS)[number];

// A model or field name exactly as the schema spells it: the Prisma model/field name, or the SQL
// table/column name.
const schemaName = (what: string) => z.string().trim().min(1, `${what} cannot be empty`);

// Better Auth's own field names mapped to the schema's. Every field defaults to Better Auth's
// standard name, so a schema that follows Better Auth's conventions needs no mapping at all.
function fieldShape<const K extends string>(fields: readonly K[]) {
  return Object.fromEntries(fields.map((field) => [field, schemaName("Field name").default(field)])) as {
    [F in K]: z.ZodDefault<ReturnType<typeof schemaName>>;
  };
}

function modelMapping<const K extends string>(defaultModel: string, fields: readonly K[]) {
  return z
    .strictObject({
      model: schemaName("Model name").default(defaultModel),
      fields: z.strictObject(fieldShape(fields)).prefault({} as never),
    })
    .prefault({});
}

// The fields of Better Auth's core tables (better-auth 1.7), apart from `id`, which every model
// must name `id`. `username` and `displayUsername` belong to Better Auth's username plugin and are
// only used when `username` is a sign-in identifier.
export const BETTER_AUTH_FIELDS = {
  user: ["name", "email", "emailVerified", "image", "createdAt", "updatedAt", "username"],
  session: ["expiresAt", "token", "createdAt", "updatedAt", "ipAddress", "userAgent", "userId"],
  account: [
    "accountId",
    "providerId",
    "userId",
    "accessToken",
    "refreshToken",
    "idToken",
    "accessTokenExpiresAt",
    "refreshTokenExpiresAt",
    "scope",
    "password",
    "createdAt",
    "updatedAt",
  ],
  verification: ["identifier", "value", "expiresAt", "createdAt", "updatedAt"],
} as const;

export type BetterAuthModel = keyof typeof BETTER_AUTH_FIELDS;

const userMapping = z
  .strictObject({
    model: schemaName("Model name").default("User"),
    fields: z
      .strictObject({
        ...fieldShape(BETTER_AUTH_FIELDS.user),
        // The username plugin keeps the username as typed here, next to the lowercase `username`
        // it signs in with. `null` leaves it out, for a user model without such a field.
        displayUsername: schemaName("Field name").nullable().default("displayUsername"),
      })
      .prefault({}),
  })
  .prefault({});

const uniqueList = <T extends z.ZodType>(item: T, what: string) =>
  z.array(item).refine((items) => new Set(items).size === items.length, `${what} must not repeat`);

// Who may enter the panel: the user's `field` must hold exactly one of `allowedValues`. There is
// no default, so a Better Auth panel never opens to every account by accident.
const accessRule = z.strictObject(
  {
    field: schemaName("Access field"),
    allowedValues: uniqueList(z.string().min(1, "Allowed values cannot be empty"), "Allowed values").min(
      1,
      "List at least one allowed value",
    ),
  },
  { error: (issue) => (issue.input === undefined ? "is required: set the field and the values that grant panel access" : undefined) },
);

const betterAuthConfig = z.strictObject({
  mode: z.literal("better-auth"),
  signIn: z
    .strictObject({
      identifiers: uniqueList(z.enum(SIGN_IN_IDENTIFIERS), "Sign-in identifiers")
        .min(1, "List at least one sign-in identifier")
        .default(["email"]),
    })
    .prefault({}),
  models: z
    .strictObject({
      user: userMapping,
      session: modelMapping("Session", BETTER_AUTH_FIELDS.session),
      account: modelMapping("Account", BETTER_AUTH_FIELDS.account),
      verification: modelMapping("Verification", BETTER_AUTH_FIELDS.verification),
    })
    .prefault({}),
  hashing: z
    .strictObject({
      algorithm: z
        .enum(PASSWORD_HASH_ALGORITHMS, {
          error: `unsupported password hash algorithm; supported: ${PASSWORD_HASH_ALGORITHMS.join(", ")}`,
        })
        .default("scrypt"),
    })
    .prefault({}),
  access: accessRule,
  sharedSessions: z.boolean().optional(),
  registration: z.strictObject({ accessValue: schemaName("Registration access value") }).optional(),
});

const authSection = z.strictObject({
  config: z
    .discriminatedUnion("mode", [z.strictObject({ mode: z.literal("env") }), betterAuthConfig])
    .prefault({ mode: "env" }),
});

export type BetterAuthConfig = z.output<typeof betterAuthConfig>;

// Fields that opt into a dedicated form control, each named explicitly by model and field. Nothing
// is inferred from names or types: an unmapped field keeps its standard control.
//
// - `file`: a Drive-backed file picker. A single file is stored in a text field as its storage path
//   (or, where `allowExternalUrls` is set, an http(s) URL as entered); `multiple` stores an ordered
//   JSON array of those strings. `media` decides how a selected file is shown: an image preview or
//   a filename with a download link.
// - `color`: a color picker writing the configured format to a text field. It needs no storage.
//
// Whether each mapping fits the schema (the field exists and can hold the value) is checked against
// the schema by src/fields/validate.ts, at init and at every update-schema.
export const FILE_MEDIA = ["image", "document"] as const;
export const COLOR_FORMATS = ["hex"] as const;

// A MIME type such as "application/pdf", or a whole family such as "image/*".
const mimeType = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/(\*|[a-z0-9][a-z0-9!#$&^_.+-]*)$/, 'must be a MIME type such as "application/pdf" or "image/*"');

const positiveInteger = (what: string) => z.number().int(`${what} must be a whole number`).positive(`${what} must be greater than 0`);

const fileMapping = z
  .strictObject({
    model: schemaName("Model name"),
    field: schemaName("Field name"),
    kind: z.literal("file"),
    media: z.enum(FILE_MEDIA),
    multiple: z.boolean().default(false),
    acceptedMimeTypes: uniqueList(mimeType, "Accepted MIME types").min(1, "List at least one MIME type, or leave the key out").optional(),
    maxSizeBytes: positiveInteger("maxSizeBytes").optional(),
    maxItems: positiveInteger("maxItems").optional(),
    allowExternalUrls: z.boolean().default(false),
  })
  .superRefine((mapping, ctx) => {
    if (mapping.maxItems !== undefined && !mapping.multiple) {
      ctx.addIssue({ code: "custom", path: ["maxItems"], message: "only applies when multiple is true" });
    }
    // An image field previews what it holds, so every type it accepts must be an image type.
    if (mapping.media === "image") {
      for (const [index, type] of (mapping.acceptedMimeTypes ?? []).entries()) {
        if (!type.startsWith("image/")) {
          ctx.addIssue({ code: "custom", path: ["acceptedMimeTypes", index], message: `"${type}" is not an image type; an image field accepts only image/* types` });
        }
      }
    }
  });

const colorMapping = z.strictObject({
  model: schemaName("Model name"),
  field: schemaName("Field name"),
  kind: z.literal("color"),
  format: z.enum(COLOR_FORMATS).default("hex"),
});

const fieldMapping = z.discriminatedUnion("kind", [fileMapping, colorMapping]);

const fieldsSection = z.strictObject({
  config: z
    .strictObject({
      mappings: z
        .array(fieldMapping)
        .default([])
        .superRefine((mappings, ctx) => {
          const seen = new Set<string>();
          mappings.forEach((mapping, index) => {
            const key = `${mapping.model}.${mapping.field}`;
            if (seen.has(key)) {
              ctx.addIssue({ code: "custom", path: [index], message: `${key} is mapped more than once` });
            }
            seen.add(key);
          });
        }),
    })
    .prefault({}),
});

export type FileFieldMapping = z.output<typeof fileMapping>;
export type ColorFieldMapping = z.output<typeof colorMapping>;
export type FieldMapping = z.output<typeof fieldMapping>;

export const designConfigSchema = z.strictObject({
  PANEL: panelSection.prefault({}),
  DATABASE: databaseSection,
  STORAGE: storageSection.prefault({}),
  AUTH: authSection.prefault({}),
  FIELDS: fieldsSection.prefault({}),
  GRAPH: graphSection.optional(),
});

export function isBetterAuth(config: DesignConfig): config is DesignConfig & { AUTH: { config: BetterAuthConfig } } {
  return config.AUTH.config.mode === "better-auth";
}

// What a developer may write (defaults may be omitted) vs. the effective, fully-resolved design.
export type DesignConfigInput = z.input<typeof designConfigSchema>;
export type DesignConfig = z.output<typeof designConfigSchema>;

export type DesignConfigResult =
  | { ok: true; config: DesignConfig }
  | { ok: false; issues: string[] };

const SECRET_KEY = /password|secret|token|credential|private[_-]?key|api[_-]?key/i;

// AUTH.config.models.<model>.fields maps Better Auth's field names (`password`, `token`,
// `accessToken`, ...) to column names: its keys name where a secret is stored, never the secret.
const isAuthFieldMapping = (at: string[]) =>
  at.length === 5 && at[0] === "AUTH" && at[1] === "config" && at[2] === "models" && at[4] === "fields";

// Strict parsing already rejects these keys, but as a generic "unrecognized key" — call them out
// as secrets so the fix (move it to .env) is obvious.
function findSecretKeys(value: unknown, at: string[] = []): string[] {
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => {
    const keyPath = [...at, key];
    const own = SECRET_KEY.test(key) && !isAuthFieldMapping(at)
      ? [`${keyPath.join(".")}: secrets must not be stored in ${DESIGN_FILE}; keep them in .env`]
      : [];
    return [...own, ...findSecretKeys(child, keyPath)];
  });
}

function formatIssue(issue: z.core.$ZodIssue): string {
  const where = issue.path.length ? issue.path.join(".") : "(root)";
  return `${where}: ${issue.message}`;
}

export function validateDesignConfig(raw: unknown): DesignConfigResult {
  const secretIssues = findSecretKeys(raw);
  if (secretIssues.length) return { ok: false, issues: secretIssues };

  const result = designConfigSchema.safeParse(raw);
  if (!result.success) return { ok: false, issues: result.error.issues.map(formatIssue) };
  return { ok: true, config: result.data };
}

export function designConfigPath(baseDir: string = process.cwd()): string {
  return path.join(baseDir, DESIGN_FILE);
}

export function readDesignConfig(baseDir: string = process.cwd()): DesignConfigResult {
  const file = designConfigPath(baseDir);
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch {
    return { ok: false, issues: [`${DESIGN_FILE} was not found at ${file}`] };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { ok: false, issues: [`${DESIGN_FILE} is not valid JSON: ${(error as Error).message}`] };
  }
  return validateDesignConfig(raw);
}

export function writeDesignConfig(config: DesignConfig, baseDir: string = process.cwd()): void {
  fs.writeFileSync(designConfigPath(baseDir), JSON.stringify(config, null, 2) + "\n");
}
