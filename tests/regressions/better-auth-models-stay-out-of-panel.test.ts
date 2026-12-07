import fs from "fs";
import os from "os";
import path from "path";

import { AUTH_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-auth";
import { installFakePrismaCli, read, snapshot } from "../helpers/generated-project";
import { runCommand } from "../helpers/run-command";

// Regression (PR #17 audit, finding 1): a Better Auth panel generated generic record screens, APIs
// and seeding for the authentication models too, so administrators could browse and edit session
// tokens and password hashes like business data. The four mapped models (with custom names here)
// must stay out of the generic panel, at init and through update-schema, for REST and tRPC.

// init runs npm install, prisma generate and scripts/acaraje-auth.ts; the auth script answers that
// the database is ready and that the first administrator was created.
jest.mock("child_process", () => ({
  execSync: jest.fn(),
  spawnSync: jest.fn((_file: string, args: string[] = []) => ({
    status: 0,
    stdout: args.includes("check") || args.includes("create-admin") ? `${AUTH_SCRIPT_RESULT_MARKER}{"ok":true}\n` : "",
    stderr: "",
  })),
}));

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

const AUTH_MODELS = ["Member", "LoginSession", "LoginAccount", "LoginVerification"];

const SCHEMA = `datasource db {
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
async function initProject(api: "rest" | "trpc"): Promise<string> {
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

// Every place the generic panel names a model: routes, tRPC handlers, page folders, the parsed
// schema the pages, relation lookups, stats and seeder read.
function expectNoAuthModels(dir: string, api: "rest" | "trpc"): void {
  const parsed = read(dir, "lib", "parsed-schema.ts");
  for (const model of AUTH_MODELS) {
    expect(fs.existsSync(path.join(dir, "app", "api", "crud", model))).toBe(false);
    expect(fs.existsSync(path.join(dir, "server", "trpc", "routers", "crud", "models", `${model}.ts`))).toBe(false);
    expect(parsed).not.toContain(`"${model}"`);
  }
  if (api === "trpc") {
    expect(read(dir, "server", "trpc", "routers", "crud", "index.ts")).not.toMatch(new RegExp(AUTH_MODELS.join("|")));
  }
  // Product stays, without a lookup into the user model: ownerId is a plain field.
  const product = api === "rest" ? path.join("app", "api", "crud", "Product", "route.ts") : path.join("server", "trpc", "routers", "crud", "models", "Product.ts");
  expect(fs.existsSync(path.join(dir, product))).toBe(true);
  expect(parsed).toContain('"ownerId"');
}

describe.each(["rest", "trpc"] as const)("a Better Auth panel (%s) with custom auth model names", (api) => {
  test("init leaves the authentication models out of the generic panel", async () => {
    const dir = await initProject(api);

    expectNoAuthModels(dir, api);
    // The dedicated Better Auth sign-in is still there.
    expect(fs.existsSync(path.join(dir, "app", "api", "auth", "[...all]", "route.ts"))).toBe(true);
    expect(read(dir, "lib", "auth", "better-auth.ts")).toContain('modelName: "member"');
  });

  test("update-schema keeps them out, and changes nothing on a re-run", async () => {
    const dir = await initProject(api);
    fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), SCHEMA.replace("  name    String\n  ownerId", "  name    String\n  price   Int?\n  ownerId"));
    fs.writeFileSync(path.join(dir, "dry-run.txt"), "");

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([]);
    expectNoAuthModels(dir, api);
    expect(read(dir, "lib", "parsed-schema.ts")).toContain('"price"');
    const after = snapshot(dir);
    expect((await runCommand("update-schema", dir)).exitCodes).toEqual([]);
    expect(snapshot(dir)).toEqual(after);
  });

  test("update-schema stops before changing anything when a mapped model no longer exists", async () => {
    const dir = await initProject(api);
    fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), SCHEMA.replace(/LoginSession/g, "UserSession"));
    fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
    const before = snapshot(dir);

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([1]);
    expect(run.output.join("\n")).toContain('AUTH.config.models.session.model: model "LoginSession" was not found in the schema');
    expect(snapshot(dir)).toEqual(before);
  });
});
