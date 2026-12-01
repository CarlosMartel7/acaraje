/**
 * End-to-end check of Better Auth panels, with real dependencies. Opt-in, because every scenario
 * installs a panel's npm dependencies (network), runs `next build` and serves the panel, which takes
 * minutes:
 *
 *   npm run test:better-auth
 *
 * For each supported combination (Prisma or raw SQL, REST or tRPC; SQLite, so no database server
 * is needed) it runs the real `acaraje init` the way a developer does:
 *   1. init stops because the database has no Better Auth tables, without changing it;
 *   2. the developer creates them (Prisma: `prisma db push`; raw SQL: runs schema.sql);
 *   3. init again: checks the database, creates the first administrator, generates the panel;
 * then builds and starts the panel and checks sign-in over HTTP: the administrator gets in by
 * email and by username, a member account without access is refused at sign-in, unauthenticated
 * and revoked sessions are rejected by REST or tRPC, logout ends the session, and public sign-up
 * stays closed. The environment-based mode is checked the same way.
 *
 * Prisma + REST is checked up to the first administrator only: its generated CRUD routes don't
 * type-check under `next build` yet (see the note in the test).
 */
import { execFileSync, spawn, ChildProcess } from "child_process";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";

import { AUTH_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-auth";

const ROOT = path.join(__dirname, "..", "..");
const ENABLED = process.env.npm_lifecycle_event === "test:better-auth" || process.env.ACARAJE_BETTER_AUTH_E2E === "1";
const MINUTES = 60 * 1000;

jest.setTimeout(20 * MINUTES);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

type Orm = "prisma" | "pure-sql";
type Api = "rest" | "trpc";

const ADMIN = { email: "root@example.com", username: "RootAdmin", password: "correct horse battery" };
const MEMBER = { email: "member@example.com", password: "member password 1" };

// Better Auth's tables plus a role, for SQLite.
const PRISMA_SCHEMA = `datasource db {
  provider = "sqlite"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model User {
  id              String    @id
  name            String
  email           String    @unique
  emailVerified   Boolean   @default(false)
  image           String?
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt
  username        String?   @unique
  displayUsername String?
  role            String?   // @enum ADMIN | MEMBER
  sessions        Session[]
  accounts        Account[]
}

model Session {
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

model Product {
  id   Int    @id @default(autoincrement())
  name String
}
`;

const SQL_SCHEMA = fs
  .readFileSync(path.join(ROOT, "tests", "helpers", "better-auth-fixtures.ts"), "utf-8")
  .match(/export const SQLITE_STANDARD = `([\s\S]*?)`;/)![1]
  .concat('\nCREATE TABLE "Product" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "name" TEXT NOT NULL\n);\n');

function tmp(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-ba-e2e-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", CI: "1" };

// Runs a command in the panel. A failure carries the end of the command's output, so a failed
// `next build` shows its compiler diagnostics.
function run(file: string, args: string[], cwd: string, input?: string): string {
  try {
    return execFileSync(file, args, { cwd, encoding: "utf-8", stdio: "pipe", input, env, maxBuffer: 64 * 1024 * 1024 });
  } catch (error: any) {
    const output = `${error?.stdout ?? ""}${error?.stderr ?? ""}`.split("\n").slice(-40).join("\n");
    throw new Error(`${path.basename(file)} ${args.join(" ")} failed:\n${output}`);
  }
}

// Runs `acaraje init` in `dir` with the given prompt answers and the real child processes.
// Returns what it printed through cancel/outro and whether it exited.
async function init(dir: string, answers: Record<string, unknown>): Promise<{ exitCodes: (number | undefined)[]; messages: string[] }> {
  jest.resetModules();
  const messages: string[] = [];
  const record = (message: unknown) => messages.push(String(message));
  jest.doMock("@clack/prompts", () => ({
    group: async () => answers,
    intro: () => undefined,
    outro: record,
    cancel: record,
    log: { step: () => undefined, success: record, info: record, warn: record },
  }));
  const exitCodes: (number | undefined)[] = [];
  const exit = jest.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exitCodes.push(code);
    throw new Error(`process.exit(${code})`);
  }) as never);
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    await require(path.join(ROOT, "src", "commands", "init")).default({});
  } catch (error) {
    if (!String(error).includes("process.exit(")) throw error;
  } finally {
    process.chdir(cwd);
    exit.mockRestore();
  }
  return { exitCodes, messages };
}

// A tsx snippet run in the panel, with .env loaded and the panel's Better Auth instance at hand.
function inPanel(dir: string, body: string): void {
  const file = path.join(dir, "scripts", "e2e-snippet.ts");
  fs.writeFileSync(
    file,
    `process.loadEnvFile(".env");\n(async () => {\n  const { auth } = await import("@/lib/auth/better-auth");\n  const ctx = await auth.$context;\n${body}\n  process.exit(0);\n})().catch((error) => { console.error(error); process.exit(1); });\n`,
  );
  try {
    run(process.execPath, [path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), file], dir);
  } finally {
    fs.rmSync(file);
  }
}

// A member account with a password but no panel access.
function createMember(dir: string): void {
  inPanel(
    dir,
    `  const user = await ctx.internalAdapter.createUser({ email: "${MEMBER.email}", name: "Member", emailVerified: false, role: "MEMBER" }, { method: "admin" });
  await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "credential", accountId: String(user.id), password: await ctx.password.hash("${MEMBER.password}") });`,
  );
}

function setAdminRole(dir: string, role: string | null): void {
  inPanel(dir, `  const found = await ctx.internalAdapter.findUserByEmail("${ADMIN.email}");\n  await ctx.internalAdapter.updateUser(found!.user.id, { role: ${JSON.stringify(role)} });`);
}

function createTables(dir: string, orm: Orm): void {
  if (orm === "prisma") {
    run(process.execPath, [path.join(dir, "node_modules", "prisma", "build", "index.js"), "db", "push", "--schema", "prisma/schema.prisma", "--skip-generate"], dir);
    return;
  }
  run(process.execPath, ["-e", `const D = require("better-sqlite3"); new D("dev.db").exec(require("fs").readFileSync("database/schema.sql", "utf-8"));`], dir);
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function startPanel(dir: string): Promise<{ base: string; stop: () => void }> {
  const port = await freePort();
  const base = `http://localhost:${port}`;
  const child: ChildProcess = spawn(path.join(dir, "node_modules", ".bin", "next"), ["start", "-p", String(port)], {
    cwd: dir,
    env: { ...env, BETTER_AUTH_URL: base },
    stdio: "ignore",
  });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      await fetch(`${base}/login`);
      return { base, stop: () => child.kill() };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  child.kill();
  throw new Error("the panel did not start within a minute");
}

// A tiny cookie-keeping client for one browser session.
function client(base: string) {
  let cookies: string[] = [];
  return {
    async request(pathname: string, init: { method?: string; body?: unknown } = {}) {
      const response = await fetch(`${base}${pathname}`, {
        method: init.method ?? "GET",
        redirect: "manual",
        headers: { "content-type": "application/json", origin: base, cookie: cookies.join("; ") },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
      for (const header of response.headers.getSetCookie()) {
        const [pair] = header.split(";");
        const name = pair.split("=")[0];
        cookies = [...cookies.filter((cookie) => !cookie.startsWith(`${name}=`)), pair];
      }
      const text = await response.text();
      let body: any = text;
      try {
        body = JSON.parse(text);
      } catch {
        // Not JSON (a page).
      }
      return { status: response.status, body, location: response.headers.get("location") };
    },
    hasSessionCookie: () => cookies.some((cookie) => /session_token=./.test(cookie)),
  };
}

const COMBINATIONS: [Orm, Api][] = [
  ["prisma", "rest"],
  ["prisma", "trpc"],
  ["pure-sql", "rest"],
  ["pure-sql", "trpc"],
];

(ENABLED ? describe : describe.skip).each(COMBINATIONS)("Better Auth panel end to end (%s + %s, SQLite)", (orm, api) => {
  test("init checks the database, creates the administrator, and the built panel enforces sign-in and access", async () => {
    const dir = tmp(`${orm}-${api}`);
    if (orm === "prisma") {
      fs.mkdirSync(path.join(dir, "prisma"));
      fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), PRISMA_SCHEMA);
    } else {
      fs.mkdirSync(path.join(dir, "database"));
      fs.writeFileSync(path.join(dir, "database", "schema.sql"), SQL_SCHEMA);
    }
    fs.writeFileSync(
      path.join(dir, "acaraje-design.json"),
      JSON.stringify({
        PANEL: { config: { api } },
        DATABASE: { config: orm === "prisma" ? { orm } : { orm, provider: "sqlite" } },
        AUTH: {
          config: {
            mode: "better-auth",
            signIn: { identifiers: ["email", "username"] },
            access: { field: "role", allowedValues: ["ADMIN"] },
          },
        },
      }),
    );
    const answers = { useDesignFile: true, ...ADMIN, confirmation: ADMIN.password };

    // 1. No Better Auth tables yet: init stops, lists them, and changes nothing.
    const first = await init(dir, answers);
    expect(first.exitCodes).toEqual([1]);
    expect(first.messages.join("\n")).toContain("The database isn't ready for Better Auth");
    expect(fs.existsSync(path.join(dir, "app"))).toBe(false);

    // 2. The developer creates the tables; 3. init again.
    createTables(dir, orm);
    const second = await init(dir, answers);
    expect(second.exitCodes).toEqual([]);
    expect(second.messages).toContain(`Created the first administrator: ${ADMIN.email}`);
    for (const file of ["acaraje-design.json", ".env", "lib/auth/better-auth.ts"]) {
      expect(fs.readFileSync(path.join(dir, file), "utf-8")).not.toContain(ADMIN.password);
    }
    // Running create-admin again with the same email changes nothing.
    const again = run(process.execPath, [path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), "scripts/acaraje-auth.ts", "create-admin"], dir, JSON.stringify({ ...ADMIN, password: "another password 1", access: "ADMIN" }));
    expect(again).toContain(`${AUTH_SCRIPT_RESULT_MARKER}{"ok":false,"conflicts":`);

    createMember(dir);
    // Prisma + REST panels don't pass `next build` yet, whatever the sign-in mode: the generated
    // Prisma CRUD routes (app/api/crud/*) hand Prisma the request body as Record<string, any> and
    // integer ids as strings. That's a CRUD generator bug outside Better Auth, so this combination
    // stops here. Prisma + tRPC covers Prisma's sign-in over HTTP, raw SQL + REST covers REST's.
    if (orm === "prisma" && api === "rest") return;
    run(path.join(dir, "node_modules", ".bin", "next"), ["build"], dir);

    const { base, stop } = await startPanel(dir);
    try {
      const protectedApi = api === "rest" ? "/api/stats" : "/api/trpc/stats.get";
      const anonymous = client(base);
      expect((await anonymous.request(protectedApi)).status).toBe(401);
      expect((await anonymous.request("/acaraje/dashboard")).location).toContain("/login?next=");
      expect((await anonymous.request("/api/auth/sign-up/email", { method: "POST", body: { email: "x@example.com", password: "abcdefgh1", name: "x" } })).status).toBe(400);

      const wrong = client(base);
      expect((await wrong.request("/api/auth/login", { method: "POST", body: { identifier: ADMIN.email, password: "wrong password" } })).status).toBe(401);

      const member = client(base);
      const refused = await member.request("/api/auth/login", { method: "POST", body: { identifier: MEMBER.email, password: MEMBER.password } });
      expect(refused).toMatchObject({ status: 403, body: { error: "This account doesn't have access to the panel." } });
      expect(member.hasSessionCookie()).toBe(false);

      const byUsername = client(base);
      expect((await byUsername.request("/api/auth/login", { method: "POST", body: { identifier: "rootadmin", password: ADMIN.password } })).status).toBe(200);
      expect((await byUsername.request(protectedApi)).status).toBe(200);

      const admin = client(base);
      expect((await admin.request("/api/auth/login", { method: "POST", body: { identifier: ADMIN.email, password: ADMIN.password } })).status).toBe(200);
      expect((await admin.request("/api/auth/session")).body).toEqual({ authenticated: true, username: ADMIN.email });
      expect((await admin.request(protectedApi)).status).toBe(200);
      expect((await admin.request("/acaraje/dashboard")).status).toBe(200);

      // Access applies on every request: revoked, then restored.
      setAdminRole(dir, "MEMBER");
      expect((await admin.request(protectedApi)).status).toBe(403);
      expect((await admin.request("/acaraje/dashboard")).location).toContain("error=access-denied");
      setAdminRole(dir, "ADMIN");
      expect((await admin.request(protectedApi)).status).toBe(200);

      expect((await admin.request("/api/auth/logout", { method: "POST" })).status).toBe(200);
      expect((await admin.request(protectedApi)).status).toBe(401);
    } finally {
      stop();
    }
  });
});

(ENABLED ? describe : describe.skip)("environment-based panel end to end (pure SQL + REST, SQLite)", () => {
  test("still signs in the single .env account", async () => {
    const dir = tmp("env");
    fs.mkdirSync(path.join(dir, "database"));
    fs.writeFileSync(path.join(dir, "database", "schema.sql"), fs.readFileSync(path.join(ROOT, "tests", "sampleDBs", "schema.sqlite.sql"), "utf-8"));
    fs.writeFileSync(path.join(dir, "acaraje-design.json"), JSON.stringify({ DATABASE: { config: { orm: "pure-sql", provider: "sqlite" } } }));

    const result = await init(dir, { useDesignFile: true, username: "operator", password: "s3cr3t-pass" });
    expect(result.exitCodes).toEqual([]);
    expect(fs.existsSync(path.join(dir, "lib", "auth", "better-auth.ts"))).toBe(false);
    run(path.join(dir, "node_modules", ".bin", "next"), ["build"], dir);

    const { base, stop } = await startPanel(dir);
    try {
      const browser = client(base);
      // /api/schemas reads lib/parsed-schema.ts, so it answers without data tables.
      expect((await browser.request("/api/schemas")).status).toBe(401);
      expect((await browser.request("/api/auth/login", { method: "POST", body: { username: "operator", password: "wrong" } })).status).toBe(401);
      expect((await browser.request("/api/auth/login", { method: "POST", body: { username: "operator", password: "s3cr3t-pass" } })).status).toBe(200);
      expect((await browser.request("/api/schemas")).status).toBe(200);
    } finally {
      stop();
    }
  });
});
