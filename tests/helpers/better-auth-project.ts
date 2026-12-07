import fs from "fs";
import os from "os";
import path from "path";

import { installFakePrismaCli } from "./generated-project";

// A Prisma + Better Auth project as `acaraje init` leaves it, with custom auth model names and a
// business model (Product) that references the user model. Callers mock child_process so the auth
// script answers that the database is ready and the first administrator was created (see the
// regression tests that use it).

const tmpDirs: string[] = [];
export function cleanupBetterAuthProjects(): void {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

export const AUTH_MODELS = ["Member", "LoginSession", "LoginAccount", "LoginVerification"];

export const SCHEMA = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Member {
  id            String         @id
  name          String
  mail          String         @unique
  emailVerified Boolean        @default(false)
  image         String?
  createdAt     DateTime       @default(now())
  updatedAt     DateTime       @updatedAt
  role          String?
  sessions      LoginSession[]
  accounts      LoginAccount[]
  products      Product[]
}

model LoginSession {
  id         String   @id
  expiresAt  DateTime
  sessionKey String   @unique
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
  ipAddress  String?
  userAgent  String?
  memberId   String
  member     Member   @relation(fields: [memberId], references: [id])
}

model LoginAccount {
  id                    String    @id
  accountId             String
  providerId            String
  memberId              String
  member                Member    @relation(fields: [memberId], references: [id])
  accessToken           String?
  refreshToken          String?
  idToken               String?
  accessTokenExpiresAt  DateTime?
  refreshTokenExpiresAt DateTime?
  scope                 String?
  credentialHash        String?
  createdAt             DateTime  @default(now())
  updatedAt             DateTime  @updatedAt
}

model LoginVerification {
  id               String   @id
  identifier       String
  verificationCode String
  expiresAt        DateTime
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
}

model Product {
  id      String  @id @default(uuid())
  name    String
  ownerId String?
  owner   Member? @relation(fields: [ownerId], references: [id])
}
`;

const DESIGN = (api: "rest" | "trpc") => ({
  PANEL: { config: { api } },
  DATABASE: { config: { orm: "prisma" } },
  AUTH: {
    config: {
      mode: "better-auth",
      models: {
        user: { model: "Member", fields: { email: "mail" } },
        session: { model: "LoginSession", fields: { token: "sessionKey", userId: "memberId" } },
        account: { model: "LoginAccount", fields: { password: "credentialHash", userId: "memberId" } },
        verification: { model: "LoginVerification", fields: { value: "verificationCode" } },
      },
      access: { field: "role", allowedValues: ["ADMIN"] },
    },
  },
});

// A project as init leaves it: the schema, the design, and the CLIs npm install would provide.
export async function initProject(api: "rest" | "trpc"): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-ba-panel-models-"));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, "prisma"));
  fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), SCHEMA);
  fs.writeFileSync(path.join(dir, "acaraje-design.json"), JSON.stringify(DESIGN(api)));
  installFakePrismaCli(dir);
  fs.mkdirSync(path.join(dir, "node_modules", "tsx", "dist"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "package.json"), JSON.stringify({ bin: { tsx: "./dist/cli.mjs" } }));
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), "");

  jest.resetModules();
  jest.doMock("@clack/prompts", () => ({
    group: async () => ({ useDesignFile: true, email: "root@example.com", password: "correct horse", confirmation: "correct horse" }),
    intro: jest.fn(),
    outro: jest.fn(),
    cancel: jest.fn(),
    log: { step: jest.fn(), success: jest.fn(), info: jest.fn(), warn: jest.fn() },
  }));
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    await require("../../src/commands/init").default({});
  } finally {
    process.chdir(cwd);
  }
  return dir;
}

