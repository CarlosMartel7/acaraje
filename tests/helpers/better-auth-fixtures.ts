import fs from "fs";
import os from "os";
import path from "path";

import { BetterAuthConfig, DesignConfig, validateDesignConfig } from "../../src/shared/design-config";
import { prismaParser } from "../../src/steps/prisma-parser";
import { sqlParser } from "../../src/steps/sql-parser";

// Schemas that fit Better Auth, and helpers to parse them and build a Better Auth design section.

const tmpDirs: string[] = [];
export function cleanupSchemas(): void {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

export function parse(text: string, kind: "prisma" | "sqlite" | "postgresql" | "mysql"): PrismaSchema.ParsedSchema {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-ba-validate-"));
  tmpDirs.push(dir);
  const file = path.join(dir, kind === "prisma" ? "schema.prisma" : "schema.sql");
  fs.writeFileSync(file, text);
  if (kind === "prisma") return prismaParser(file);
  return sqlParser(file, ({ sqlite: "Sqlite", postgresql: "PostgreSql", mysql: "Mysql" } as const)[kind]);
}

// A Better Auth section with defaults filled in, as init reads it from acaraje-design.json.
export function authConfig(overrides: Record<string, unknown> = {}, orm: "prisma" | "pure-sql" = "prisma"): BetterAuthConfig {
  const result = validateDesignConfig({
    DATABASE: { config: orm === "prisma" ? { orm } : { orm, provider: "sqlite" } },
    AUTH: { config: { mode: "better-auth", access: { field: "role", allowedValues: ["ADMIN"] }, ...overrides } },
  });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  return (result.config as DesignConfig).AUTH.config as BetterAuthConfig;
}

// Better Auth's standard Prisma models (what `npx @better-auth/cli generate` writes), plus a role.
export const PRISMA_HEADER = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}
`;
export const PRISMA_ROLE = `enum Role {
  ADMIN
  EDITOR
  MEMBER
}
`;
export const PRISMA_USER = `model User {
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
export const PRISMA_REST = `model Session {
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
export const PRISMA_STANDARD = PRISMA_HEADER + PRISMA_ROLE + PRISMA_USER + PRISMA_REST;

// The same tables in raw SQLite with integer ids: flags are 0/1 integers, dates are text.
export const SQLITE_STANDARD = `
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

