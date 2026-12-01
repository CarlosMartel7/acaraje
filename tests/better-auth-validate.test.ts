import fs from "fs";
import os from "os";
import path from "path";

import { validateBetterAuth } from "../src/auth/validate";
import { BetterAuthConfig, DesignConfig, validateDesignConfig } from "../src/shared/design-config";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function parse(text: string, kind: "prisma" | "sqlite" | "postgresql" | "mysql"): PrismaSchema.ParsedSchema {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-ba-validate-"));
  tmpDirs.push(dir);
  const file = path.join(dir, kind === "prisma" ? "schema.prisma" : "schema.sql");
  fs.writeFileSync(file, text);
  if (kind === "prisma") return prismaParser(file);
  return sqlParser(file, ({ sqlite: "Sqlite", postgresql: "PostgreSql", mysql: "Mysql" } as const)[kind]);
}

// A Better Auth section with defaults filled in, as init reads it from acaraje-design.json.
function authConfig(overrides: Record<string, unknown> = {}, orm: "prisma" | "pure-sql" = "prisma"): BetterAuthConfig {
  const result = validateDesignConfig({
    DATABASE: { config: orm === "prisma" ? { orm } : { orm, provider: "sqlite" } },
    AUTH: { config: { mode: "better-auth", access: { field: "role", allowedValues: ["ADMIN"] }, ...overrides } },
  });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  return (result.config as DesignConfig).AUTH.config as BetterAuthConfig;
}

// Better Auth's standard Prisma models (what `npx @better-auth/cli generate` writes), plus a role.
const PRISMA_HEADER = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
`;
const PRISMA_ROLE = `enum Role {
  ADMIN
  EDITOR
  MEMBER
}
`;
const PRISMA_USER = `model User {
  id              String    @id
  name            String
  email           String    @unique
  emailVerified   Boolean   @default(false)
  image           String?
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt
  username        String?   @unique
  displayUsername String?
  role            Role      @default(MEMBER)
  sessions        Session[]
  accounts        Account[]
}
`;
const PRISMA_REST = `model Session {
  id        String   @id
  expiresAt DateTime
  token     String   @unique
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  ipAddress String?
  userAgent String?
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
}

model Account {
  id                    String    @id
  accountId             String
  providerId            String
  userId                String
  user                  User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  accessToken           String?
  refreshToken          String?
  idToken               String?
  accessTokenExpiresAt  DateTime?
  refreshTokenExpiresAt DateTime?
  scope                 String?
  password              String?
  createdAt             DateTime  @default(now())
  updatedAt             DateTime  @updatedAt
}

model Verification {
  id         String   @id
  identifier String
  value      String
  expiresAt  DateTime
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
}
`;
const PRISMA_STANDARD = PRISMA_HEADER + PRISMA_ROLE + PRISMA_USER + PRISMA_REST;

// The same tables in raw SQLite with integer ids: flags are 0/1 integers, dates are text.
const SQLITE_STANDARD = `
CREATE TABLE "User" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "emailVerified" INTEGER NOT NULL DEFAULT 0,
  "image" TEXT,
  "createdAt" TEXT NOT NULL,
  "updatedAt" DATETIME NOT NULL,
  "username" TEXT UNIQUE,
  "displayUsername" TEXT,
  "role" TEXT -- @enum ADMIN | MEMBER
);

CREATE TABLE "Session" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "expiresAt" DATETIME NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "createdAt" DATETIME NOT NULL,
  "updatedAt" DATETIME NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "userId" INTEGER NOT NULL REFERENCES "User"("id")
);

CREATE TABLE "Account" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "userId" INTEGER NOT NULL REFERENCES "User"("id"),
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" DATETIME,
  "refreshTokenExpiresAt" DATETIME,
  "scope" TEXT,
  "password" TEXT,
  "createdAt" DATETIME NOT NULL,
  "updatedAt" DATETIME NOT NULL
);

CREATE TABLE "Verification" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expiresAt" DATETIME NOT NULL,
  "createdAt" DATETIME NOT NULL,
  "updatedAt" DATETIME NOT NULL
);
`;

function issuesOf(result: ReturnType<typeof validateBetterAuth>): string[] {
  if (result.ok) throw new Error("expected the configuration to be rejected");
  return result.issues;
}

describe("validateBetterAuth", () => {
  test("accepts Better Auth's standard Prisma models with an enum access field", () => {
    const result = validateBetterAuth(authConfig(), parse(PRISMA_STANDARD, "prisma"), { orm: "prisma" });

    expect(result).toEqual({
      ok: true,
      resolved: expect.objectContaining({ provider: "postgresql", idGeneration: "default", accessFieldValues: ["ADMIN", "EDITOR", "MEMBER"] }),
    });
    // email-only: the username plugin's fields aren't used.
    expect(result.ok && Object.keys(result.resolved.fields.user)).not.toContain("username");
  });

  test("accepts raw SQLite tables with auto-increment ids, integer flags and text dates", () => {
    const result = validateBetterAuth(authConfig({}, "pure-sql"), parse(SQLITE_STANDARD, "sqlite"), { orm: "pure-sql", provider: "sqlite" });

    expect(result).toEqual({
      ok: true,
      resolved: expect.objectContaining({ provider: "sqlite", idGeneration: "serial", accessFieldValues: ["ADMIN", "MEMBER"] }),
    });
  });

  test("uses UUIDs when every id is a PostgreSQL UUID column", () => {
    const schema = SQLITE_STANDARD.replace(/"id" INTEGER PRIMARY KEY AUTOINCREMENT/g, '"id" UUID PRIMARY KEY')
      .replace(/"userId" INTEGER/g, '"userId" UUID')
      .replace(/"emailVerified" INTEGER NOT NULL DEFAULT 0/, '"emailVerified" BOOLEAN NOT NULL DEFAULT false')
      .replace(/"createdAt" TEXT/, '"createdAt" TIMESTAMP');

    const result = validateBetterAuth(authConfig({}, "pure-sql"), parse(schema, "postgresql"), { orm: "pure-sql", provider: "postgresql" });

    expect(result.ok && result.resolved.idGeneration).toBe("uuid");
  });

  test("follows edited model and field names", () => {
    const schema = PRISMA_STANDARD.replace("model User {", "model Member {")
      .replace(/User(\s+@relation)/g, "Member$1")
      .replace("  email           String    @unique", "  mail            String    @unique")
      .replace("password              String?", "secretHash            String?");

    const result = validateBetterAuth(
      authConfig({ models: { user: { model: "Member", fields: { email: "mail" } }, account: { fields: { password: "secretHash" } } } }),
      parse(schema, "prisma"),
      { orm: "prisma" },
    );

    expect(result.ok).toBe(true);
    expect(result.ok && result.resolved.fields.user.email).toBe("mail");
    expect(result.ok && result.resolved.fields.account.password).toBe("secretHash");
  });

  test("reports every missing model and field at once", () => {
    const schema = (PRISMA_HEADER + PRISMA_ROLE + PRISMA_USER + PRISMA_REST)
      .replace(/model Verification \{[\s\S]*?\n\}\n/, "")
      .replace("  emailVerified   Boolean   @default(false)\n", "")
      .replace("  ipAddress String?\n", "");

    expect(issuesOf(validateBetterAuth(authConfig(), parse(schema, "prisma"), { orm: "prisma" }))).toEqual([
      'AUTH.config.models.verification.model: model "Verification" was not found in the schema',
      'AUTH.config.models.user.fields.emailVerified: model "User" has no field "emailVerified"',
      'AUTH.config.models.session.fields.ipAddress: model "Session" has no field "ipAddress"',
    ]);
  });

  test("checks types, uniqueness and optional fields, in SQL words for a SQL schema", () => {
    const schema = SQLITE_STANDARD.replace('"email" TEXT NOT NULL UNIQUE', '"email" TEXT NOT NULL')
      .replace('"token" TEXT NOT NULL UNIQUE', '"token" INTEGER NOT NULL UNIQUE')
      .replace('"image" TEXT,', '"image" TEXT NOT NULL,')
      .replace('"expiresAt" DATETIME NOT NULL,\n  "token"', '"expiresAt" REAL NOT NULL,\n  "token"');

    expect(
      issuesOf(validateBetterAuth(authConfig({}, "pure-sql"), parse(schema, "sqlite"), { orm: "pure-sql", provider: "sqlite" })),
    ).toEqual([
      'AUTH.config.models.user.fields.email: "User.email" must be unique, since Better Auth finds accounts by it',
      'AUTH.config.models.user.fields.image: "User.image" must be optional or have a default, since Better Auth can leave it empty',
      'AUTH.config.models.session.fields.expiresAt: "Session.expiresAt" must be a date/time column',
      'AUTH.config.models.session.fields.token: "Session.token" must be text column',
    ]);
  });

  test("requires the username plugin's fields only when username is a sign-in identifier", () => {
    const withoutUsername = PRISMA_STANDARD.replace("  username        String?   @unique\n", "").replace("  displayUsername String?\n", "");
    const schema = parse(withoutUsername, "prisma");

    expect(validateBetterAuth(authConfig(), schema, { orm: "prisma" }).ok).toBe(true);
    expect(issuesOf(validateBetterAuth(authConfig({ signIn: { identifiers: ["username"] } }), schema, { orm: "prisma" }))).toEqual([
      'AUTH.config.models.user.fields.username: model "User" has no field "username"',
      'AUTH.config.models.user.fields.displayUsername: model "User" has no field "displayUsername"',
    ]);

    // A user model with a unique username but no display username, both identifiers.
    const usernameOnly = parse(PRISMA_STANDARD.replace("  displayUsername String?\n", ""), "prisma");
    const result = validateBetterAuth(
      authConfig({ signIn: { identifiers: ["email", "username"] }, models: { user: { fields: { displayUsername: null } } } }),
      usernameOnly,
      { orm: "prisma" },
    );
    expect(result.ok && result.resolved.fields.user).toMatchObject({ email: "email", username: "username" });
    expect(result.ok && result.resolved.fields.user).not.toHaveProperty("displayUsername");

    const notUnique = parse(PRISMA_STANDARD.replace("username        String?   @unique", "username        String?"), "prisma");
    expect(issuesOf(validateBetterAuth(authConfig({ signIn: { identifiers: ["username"] } }), notUnique, { orm: "prisma" }))).toEqual([
      'AUTH.config.models.user.fields.username: "User.username" must be unique, since Better Auth finds accounts by it',
    ]);
  });

  test("checks the access rule against the user model", () => {
    const schema = parse(PRISMA_STANDARD.replace("  role            Role      @default(MEMBER)\n", "  role            Role      @default(MEMBER)\n  level           Int       @default(0)\n  team            String?\n"), "prisma");
    const access = (field: string, allowedValues: string[]) => authConfig({ access: { field, allowedValues } });

    expect(issuesOf(validateBetterAuth(access("role", ["ADMIN", "OWNER", "ROOT"]), schema, { orm: "prisma" }))).toEqual([
      'AUTH.config.access.allowedValues: "OWNER", "ROOT" are not a value of "User.role" (ADMIN, EDITOR, MEMBER)',
    ]);
    expect(issuesOf(validateBetterAuth(access("level", ["9"]), schema, { orm: "prisma" }))).toEqual([
      'AUTH.config.access.field: "User.level" must be a text or enum field',
    ]);
    expect(issuesOf(validateBetterAuth(access("groups", ["x"]), schema, { orm: "prisma" }))).toEqual([
      'AUTH.config.access.field: model "User" has no field "groups"',
    ]);
    // Better Auth lets users edit their own name: it can never grant access.
    expect(issuesOf(validateBetterAuth(access("name", ["boss"]), schema, { orm: "prisma" }))).toEqual([
      'AUTH.config.access.field: "name" is one of Better Auth\'s own user fields; use a separate field such as "role"',
    ]);
    // Free text accepts any exact value.
    expect(validateBetterAuth(access("team", ["platform"]), schema, { orm: "prisma" })).toEqual({
      ok: true,
      resolved: expect.objectContaining({ accessFieldValues: null }),
    });
  });

  test("rejects required columns Better Auth can't fill, and lets the access field be required", () => {
    const schema = parse(PRISMA_STANDARD.replace("  role            Role      @default(MEMBER)", "  role            Role\n  phone           String"), "prisma");

    expect(issuesOf(validateBetterAuth(authConfig(), schema, { orm: "prisma" }))).toEqual([
      'AUTH.config.models.user: "User.phone" is required but Better Auth never fills it; make it optional, give it a default, or map it to a Better Auth field',
    ]);
  });

  test("needs one kind of id everywhere, references that match it, and database-assigned numbers", () => {
    const mixed = parse(PRISMA_STANDARD.replace(/model Verification \{\n  id         String   @id/, "model Verification {\n  id         Int      @id @default(autoincrement())"), "prisma");
    expect(issuesOf(validateBetterAuth(authConfig(), mixed, { orm: "prisma" }))).toEqual([
      "AUTH.config.models: Better Auth needs the same kind of id in every model; found User (string), Session (string), Account (string), Verification (auto-increment)",
    ]);

    const badReference = parse(PRISMA_STANDARD.replace("  userId    String\n", "  userId    Int\n"), "prisma");
    expect(issuesOf(validateBetterAuth(authConfig(), badReference, { orm: "prisma" }))).toEqual([
      'AUTH.config.models.session.fields.userId: "Session.userId" must have the same type as "User.id"',
    ]);

    const manualNumbers = parse(PRISMA_STANDARD.replace("  id              String    @id", "  id              Int       @id"), "prisma");
    expect(issuesOf(validateBetterAuth(authConfig(), manualNumbers, { orm: "prisma" }))[0]).toBe(
      'AUTH.config.models.user.model: "User.id" must be text, a UUID, or an auto-incrementing integer for Better Auth',
    );
  });

  test("gives each Better Auth record and field its own model and column", () => {
    const schema = parse(PRISMA_STANDARD, "prisma");

    expect(
      issuesOf(
        validateBetterAuth(
          authConfig({ models: { verification: { model: "Session" }, session: { fields: { createdAt: "updatedAt" } } } }),
          schema,
          { orm: "prisma" },
        ),
      ),
    ).toEqual(
      expect.arrayContaining([
        'AUTH.config.models: session, verification all use model "Session"; each needs its own model',
        'AUTH.config.models.session.fields.updatedAt: field "updatedAt" already holds createdAt; each Better Auth field needs its own field',
      ]),
    );
  });

  test("rejects a database Better Auth isn't generated for", () => {
    const schema = parse(PRISMA_STANDARD.replace('provider = "postgresql"', 'provider = "mongodb"'), "prisma");

    expect(issuesOf(validateBetterAuth(authConfig(), schema, { orm: "prisma" }))).toEqual([
      'Better Auth needs a postgresql, mysql or sqlite database; the schema uses "mongodb"',
    ]);
  });
});
