import { BETTER_AUTH_FIELDS, BetterAuthConfig, BetterAuthModel, ORMS, SQL_PROVIDERS } from "../shared/design-config";

// Checks a Better Auth section of acaraje-design.json against the schema it will run on, before
// anything is generated or any database is touched. Every problem that can be seen in the schema
// file is reported at once; what only the live database can tell (its actual tables) is checked
// later, against the database itself.
//
// Names follow the schema: Prisma model and field names, or SQL table and column names.

type Orm = (typeof ORMS)[number];
type SqlProvider = (typeof SQL_PROVIDERS)[number];

// What Better Auth stores in a field: text, a flag, a timestamp, or a reference to a user's id.
type FieldKind = "string" | "boolean" | "date" | "user-reference";

type FieldRule = {
  kind: FieldKind;
  // Better Auth may insert a row without this field, so the schema must let it be empty.
  optional?: boolean;
  // Better Auth looks rows up by this field and expects at most one match.
  unique?: boolean;
};

// Better Auth 1.7's core tables plus its username plugin, field by field (see BETTER_AUTH_FIELDS).
const FIELD_RULES: { [M in BetterAuthModel]: Record<string, FieldRule> } = {
  user: {
    name: { kind: "string" },
    email: { kind: "string", unique: true },
    emailVerified: { kind: "boolean" },
    image: { kind: "string", optional: true },
    createdAt: { kind: "date" },
    updatedAt: { kind: "date" },
    username: { kind: "string", unique: true },
    displayUsername: { kind: "string" },
  },
  session: {
    expiresAt: { kind: "date" },
    token: { kind: "string", unique: true },
    createdAt: { kind: "date" },
    updatedAt: { kind: "date" },
    ipAddress: { kind: "string", optional: true },
    userAgent: { kind: "string", optional: true },
    userId: { kind: "user-reference" },
  },
  account: {
    accountId: { kind: "string" },
    providerId: { kind: "string" },
    userId: { kind: "user-reference" },
    accessToken: { kind: "string", optional: true },
    refreshToken: { kind: "string", optional: true },
    idToken: { kind: "string", optional: true },
    accessTokenExpiresAt: { kind: "date", optional: true },
    refreshTokenExpiresAt: { kind: "date", optional: true },
    scope: { kind: "string", optional: true },
    password: { kind: "string", optional: true },
    createdAt: { kind: "date" },
    updatedAt: { kind: "date" },
  },
  verification: {
    identifier: { kind: "string" },
    value: { kind: "string" },
    expiresAt: { kind: "date" },
    createdAt: { kind: "date" },
    updatedAt: { kind: "date" },
  },
};

const MODELS = Object.keys(BETTER_AUTH_FIELDS) as BetterAuthModel[];

// How Better Auth creates ids, decided by the id fields: its own random strings for text ids,
// UUIDs for UUID columns, and database-assigned numbers for auto-incrementing integer ids.
export type IdGeneration = "default" | "uuid" | "serial";

export type ResolvedBetterAuth = {
  config: BetterAuthConfig;
  // The database the schema targets (Prisma reads it from the datasource block).
  provider: SqlProvider;
  idGeneration: IdGeneration;
  // Better Auth field -> schema field, for every field Better Auth uses with this configuration.
  fields: { [M in BetterAuthModel]: Record<string, string> };
  // The values the access field can hold, when the schema constrains it (an enum); otherwise null.
  accessFieldValues: string[] | null;
};

export type BetterAuthValidation = { ok: true; resolved: ResolvedBetterAuth } | { ok: false; issues: string[] };

// The Better Auth fields in use: the username plugin's only when `username` signs people in, and
// displayUsername only when it is mapped.
export function activeFields(config: BetterAuthConfig): { [M in BetterAuthModel]: Record<string, string> } {
  const usesUsername = config.signIn.identifiers.includes("username");
  const user: Record<string, string> = {};
  for (const [field, column] of Object.entries(config.models.user.fields)) {
    if ((field === "username" || field === "displayUsername") && !usesUsername) continue;
    if (column === null) continue;
    user[field] = column;
  }
  return {
    user,
    session: { ...config.models.session.fields },
    account: { ...config.models.account.fields },
    verification: { ...config.models.verification.fields },
  };
}

type IdKind = "string" | "uuid" | "serial" | "unsupported";

// A column type reduced to what Better Auth cares about.
type ColumnKind = "string" | "uuid" | "boolean" | "date" | "integer" | "other";

function sqlColumnKind(type: string, provider: SqlProvider): ColumnKind {
  const base = type.toUpperCase().replace(/\(.*$/, "").trim();
  if (base === "UUID") return "uuid";
  if (["TEXT", "VARCHAR", "CHAR", "CHARACTER", "NVARCHAR", "NCHAR", "CLOB", "CITEXT", "TINYTEXT", "MEDIUMTEXT", "LONGTEXT"].includes(base)) {
    return "string";
  }
  if (["BOOLEAN", "BOOL"].includes(base)) return "boolean";
  // MySQL spells booleans TINYINT(1).
  if (provider === "mysql" && /^TINYINT\(1\)$/i.test(type.trim())) return "boolean";
  if (["DATETIME", "TIMESTAMP", "TIMESTAMPTZ", "DATE"].includes(base)) return "date";
  if (["INT", "INTEGER", "BIGINT", "SMALLINT", "TINYINT", "MEDIUMINT", "SERIAL", "BIGSERIAL", "SMALLSERIAL"].includes(base)) {
    return "integer";
  }
  return "other";
}

function prismaColumnKind(field: PrismaSchema.PrismaField): ColumnKind {
  switch (field.type) {
    case "String":
      return field.attributes.includes("@db.Uuid") ? "uuid" : "string";
    case "Boolean":
      return "boolean";
    case "DateTime":
      return "date";
    case "Int":
      return "integer";
    default:
      return "other";
  }
}

// Whether a column can hold what Better Auth stores in it. SQLite has no boolean or date types:
// Better Auth stores flags as 0/1 integers there, and timestamps as ISO text.
function accepts(kind: Exclude<FieldKind, "user-reference">, column: ColumnKind, provider: SqlProvider): boolean {
  switch (kind) {
    case "string":
      return column === "string" || column === "uuid";
    case "boolean":
      return column === "boolean" || (column === "integer" && provider !== "postgresql");
    case "date":
      return column === "date" || (provider === "sqlite" && column === "string");
  }
}

const KIND_LABEL: Record<Exclude<FieldKind, "user-reference">, string> = {
  string: "text",
  boolean: "a boolean",
  date: "a date/time",
};

export function validateBetterAuth(
  config: BetterAuthConfig,
  schema: PrismaSchema.ParsedSchema,
  database: { orm: Orm; provider?: SqlProvider },
): BetterAuthValidation {
  const issues: string[] = [];
  const isPrisma = database.orm === "prisma";
  const modelWord = isPrisma ? "model" : "table";
  const fieldWord = isPrisma ? "field" : "column";

  const provider = resolveProvider(schema, database);
  if (!provider) {
    return { ok: false, issues: [`Better Auth needs a postgresql, mysql or sqlite database; the schema uses "${schema.datasource?.provider}"`] };
  }

  const columnKind = (field: PrismaSchema.PrismaField) => (isPrisma ? prismaColumnKind(field) : sqlColumnKind(field.type, provider));
  // A Prisma relation field is virtual (`user User @relation(...)`); a SQL foreign key is a column.
  const isColumn = (field: PrismaSchema.PrismaField) => !field.isList && !(isPrisma && field.isRelation);
  const hasDefault = (field: PrismaSchema.PrismaField) => field.hasDefault || field.attributes.includes("@updatedAt");

  const fields = activeFields(config);
  const models = new Map<BetterAuthModel, PrismaSchema.PrismaModel>();

  // Each Better Auth record needs its own model.
  const byName = new Map<string, BetterAuthModel[]>();
  for (const model of MODELS) {
    const name = config.models[model].model;
    byName.set(name, [...(byName.get(name) ?? []), model]);
  }
  for (const [name, owners] of byName) {
    if (owners.length > 1) {
      issues.push(`AUTH.config.models: ${owners.join(", ")} all use ${modelWord} "${name}"; each needs its own ${modelWord}`);
    }
  }

  for (const model of MODELS) {
    const at = `AUTH.config.models.${model}`;
    const name = config.models[model].model;
    const found = schema.models.find((candidate) => candidate.name === name);
    if (!found) {
      issues.push(`${at}.model: ${modelWord} "${name}" was not found in the schema`);
      continue;
    }
    models.set(model, found);
  }

  // Ids: one strategy for every model, since Better Auth applies a single one.
  const idKinds = new Map<BetterAuthModel, IdKind>();
  for (const [model, found] of models) {
    const id = found.fields.find((field) => field.name === "id");
    if (!id || !id.isId) {
      issues.push(`AUTH.config.models.${model}.model: ${modelWord} "${found.name}" needs a primary key ${fieldWord} named "id"`);
      continue;
    }
    const kind = idKind(id, columnKind(id), isPrisma, provider);
    if (kind === "unsupported") {
      issues.push(
        `AUTH.config.models.${model}.model: "${found.name}.id" must be text, a UUID, or an auto-incrementing integer for Better Auth`,
      );
      continue;
    }
    idKinds.set(model, kind);
  }
  const distinctIds = new Set(idKinds.values());
  if (distinctIds.size > 1) {
    const listed = [...idKinds].map(([model, kind]) => `${config.models[model].model} (${kind === "serial" ? "auto-increment" : kind})`);
    issues.push(`AUTH.config.models: Better Auth needs the same kind of id in every model; found ${listed.join(", ")}`);
  }
  const userIdKind = idKinds.get("user");

  // Mapped fields: present, of a type that holds Better Auth's value, and only used once.
  for (const [model, found] of models) {
    const at = `AUTH.config.models.${model}.fields`;
    const seen = new Map<string, string>();
    for (const [authField, column] of Object.entries(fields[model])) {
      const rule = FIELD_RULES[model][authField];
      const where = `${at}.${authField}`;

      const previous = seen.get(column);
      if (previous) {
        issues.push(`${where}: ${fieldWord} "${column}" already holds ${previous}; each Better Auth field needs its own ${fieldWord}`);
        continue;
      }
      seen.set(column, authField);

      const field = found.fields.find((candidate) => candidate.name === column);
      if (!field || !isColumn(field)) {
        issues.push(`${where}: ${modelWord} "${found.name}" has no ${fieldWord} "${column}"`);
        continue;
      }

      const kind = columnKind(field);
      if (rule.kind === "user-reference") {
        if (userIdKind && !referenceFits(userIdKind, kind)) {
          issues.push(`${where}: "${found.name}.${column}" must have the same type as "${config.models.user.model}.id"`);
        }
      } else if (!accepts(rule.kind, kind, provider)) {
        issues.push(`${where}: "${found.name}.${column}" must be ${KIND_LABEL[rule.kind]} ${fieldWord}`);
      }

      if (rule.optional && field.isRequired && !hasDefault(field)) {
        issues.push(`${where}: "${found.name}.${column}" must be optional or have a default, since Better Auth can leave it empty`);
      }
      if (rule.unique && !field.isUnique && !field.isId) {
        issues.push(`${where}: "${found.name}.${column}" must be unique, since Better Auth finds accounts by it`);
      }
    }
  }

  // Access rule: a text or enum field on the user model, outside Better Auth's own fields, so a
  // user can never change it through Better Auth's profile endpoints.
  let accessFieldValues: string[] | null = null;
  const user = models.get("user");
  const { field: accessName, allowedValues } = config.access;
  if (user) {
    const access = user.fields.find((field) => field.name === accessName);
    if (accessName === "id" || Object.values(fields.user).includes(accessName)) {
      issues.push(`AUTH.config.access.field: "${accessName}" is one of Better Auth's own user fields; use a separate field such as "role"`);
    } else if (!access || !isColumn(access)) {
      issues.push(`AUTH.config.access.field: ${modelWord} "${user.name}" has no ${fieldWord} "${accessName}"`);
    } else {
      accessFieldValues = enumValues(access, schema);
      const isText = columnKind(access) === "string";
      if (!accessFieldValues && !isText) {
        issues.push(`AUTH.config.access.field: "${user.name}.${accessName}" must be a text or enum ${fieldWord}`);
      } else if (accessFieldValues) {
        const unknown = allowedValues.filter((value) => !accessFieldValues!.includes(value));
        if (unknown.length) {
          issues.push(
            `AUTH.config.access.allowedValues: ${unknown.map((value) => `"${value}"`).join(", ")} ` +
              `${unknown.length === 1 ? "is" : "are"} not a value of "${user.name}.${accessName}" (${accessFieldValues.join(", ")})`,
          );
        }
      }
    }
  }

  if (config.registration) {
    const value = config.registration.accessValue;
    if (allowedValues.includes(value) || (accessFieldValues && !accessFieldValues.includes(value))) {
      issues.push("AUTH.config.registration.accessValue must be a valid role without panel access");
    }
  }

  // Columns Better Auth doesn't know about must accept rows it inserts without them.
  for (const [model, found] of models) {
    const used = new Set([...Object.values(fields[model]), "id", ...(model === "user" ? [accessName] : [])]);
    for (const field of found.fields) {
      if (!isColumn(field) || used.has(field.name) || !field.isRequired || hasDefault(field)) continue;
      issues.push(
        `AUTH.config.models.${model}: "${found.name}.${field.name}" is required but Better Auth never fills it; ` +
          `make it optional, give it a default, or map it to a Better Auth field`,
      );
    }
  }

  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    resolved: {
      config,
      provider,
      idGeneration: userIdKind === "serial" ? "serial" : userIdKind === "uuid" ? "uuid" : "default",
      fields,
      accessFieldValues,
    },
  };
}

function resolveProvider(schema: PrismaSchema.ParsedSchema, database: { orm: Orm; provider?: SqlProvider }): SqlProvider | undefined {
  if (database.orm === "pure-sql") return database.provider;
  const provider = schema.datasource?.provider;
  return (SQL_PROVIDERS as readonly string[]).includes(provider ?? "") ? (provider as SqlProvider) : undefined;
}

function idKind(id: PrismaSchema.PrismaField, kind: ColumnKind, isPrisma: boolean, provider: SqlProvider): IdKind {
  if (kind === "string") return "string";
  if (kind === "uuid") return "uuid";
  if (kind !== "integer") return "unsupported";
  // Better Auth leaves numeric ids to the database, so it must assign them.
  const autoIncrements = isPrisma
    ? id.type === "Int" && /@default\(\s*autoincrement\(\s*\)\s*\)/.test(id.rawLine)
    : id.attributes.includes("@auto-increment") ||
      /SERIAL/i.test(id.type) ||
      // SQLite assigns an INTEGER PRIMARY KEY the row id.
      (provider === "sqlite" && /^INTEGER$/i.test(id.type));
  return autoIncrements ? "serial" : "unsupported";
}

function referenceFits(userId: IdKind, column: ColumnKind): boolean {
  if (userId === "serial") return column === "integer";
  if (userId === "uuid") return column === "uuid";
  return column === "string";
}

function enumValues(field: PrismaSchema.PrismaField, schema: PrismaSchema.ParsedSchema): string[] | null {
  if (field.pseudoEnumValues?.length) return field.pseudoEnumValues;
  const named = schema.enums.find((candidate) => candidate.name === field.type);
  return named ? named.values : null;
}
