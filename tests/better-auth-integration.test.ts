import fs from "fs";
import os from "os";
import path from "path";

import { validateBetterAuth } from "../src/auth/validate";
import { generateAuth } from "../src/steps/generate-auth";
import { generateComponents } from "../src/steps/generate-components";
import { generateConfigFiles } from "../src/steps/generate-config-files";
import { betterAuthLoginField } from "../templates/components/routes/login/login-form";
import { PRISMA_STANDARD, SQLITE_STANDARD, authConfig, cleanupSchemas, parse } from "./helpers/better-auth-fixtures";
import { typeCheckBetterAuth } from "./helpers/type-check";

jest.setTimeout(120000);

const tmpDirs: string[] = [];
afterAll(() => {
  cleanupSchemas();
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

type Orm = "prisma" | "pure-sql";

// The sign-in parts of a Better Auth panel, generated the way init generates them.
function panel(orm: Orm, overrides: Record<string, unknown> = {}, files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-ba-panel-"));
  tmpDirs.push(dir);
  for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), content);
  const schema = orm === "prisma" ? parse(PRISMA_STANDARD, "prisma") : parse(SQLITE_STANDARD, "sqlite");
  const result = validateBetterAuth(authConfig(overrides, orm), schema, orm === "prisma" ? { orm } : { orm, provider: "sqlite" });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  const { resolved } = result;
  generateAuth(dir, { resolved, orm });
  generateConfigFiles("Backoffice", resolved.provider, "minio", false, "", "", "rest", dir, resolved);
  generateComponents("Backoffice", "rest", dir, betterAuthLoginField(resolved.config.signIn.identifiers));
  return dir;
}

const read = (dir: string, ...segments: string[]) => fs.readFileSync(path.join(dir, ...segments), "utf-8");
const exists = (dir: string, ...segments: string[]) => fs.existsSync(path.join(dir, ...segments));

describe("a generated Better Auth panel", () => {
  test("signs in through Better Auth only: no .env admin account anywhere", () => {
    const dir = panel("prisma");

    for (const file of ["better-auth.ts", "session.ts", "require-auth.ts", "index.ts"]) {
      expect(exists(dir, "lib", "auth", file)).toBe(true);
    }
    for (const file of ["config.ts", "credentials.ts", "session-token.ts"]) {
      expect(exists(dir, "lib", "auth", file)).toBe(false);
    }
    for (const file of [".env", ".env.example", "proxy.ts", "lib/auth/require-auth.ts", "app/api/auth/login/route.ts"]) {
      expect(read(dir, file)).not.toMatch(/ACARAJE_ADMIN|ACARAJE_AUTH_SECRET/);
    }
    expect(read(dir, ".env.example")).toContain("BETTER_AUTH_SECRET=");
    expect(JSON.parse(read(dir, "package.json")).dependencies["better-auth"]).toBeDefined();
  });

  test("serves Better Auth's endpoints with public sign-up disabled", () => {
    const dir = panel("pure-sql");

    expect(read(dir, "app", "api", "auth", "[...all]", "route.ts")).toContain("toNextJsHandler(auth)");
    expect(read(dir, "lib", "auth", "better-auth.ts")).toContain("disableSignUp: true");
  });

  test("checks the session through Better Auth in the proxy, for pages and APIs", () => {
    const proxy = read(panel("prisma"), "proxy.ts");

    expect(proxy).toContain("getSessionFromHeaders(request.headers)");
    expect(proxy).toContain('const ACARAJE_BASE = "/backoffice";');
    expect(proxy).toContain('matcher: ["/login", "/backoffice/:path*", "/api/:path*"]');
  });

  test.each([
    [["email"], "Email", "signInEmail", "signInUsername", "Invalid email or password"],
    [["username"], "Username", "signInUsername", "signInEmail", "Invalid username or password"],
  ] as const)("signs in with %j only", (identifiers, label, uses, never, invalid) => {
    const dir = panel("pure-sql", { signIn: { identifiers } });
    const login = read(dir, "app", "api", "auth", "login", "route.ts");

    expect(login).toContain(`auth.api.${uses}`);
    expect(login).not.toContain(`auth.api.${never}`);
    expect(login).toContain(invalid);
    const form = read(dir, "components", "routes", "login", "login-form.tsx");
    expect(form).toContain(label);
    expect(form).toContain("identifier: value.username");
  });

  test("with both identifiers, treats an identifier containing @ as an email", () => {
    const dir = panel("prisma", { signIn: { identifiers: ["email", "username"] } });

    const login = read(dir, "app", "api", "auth", "login", "route.ts").replace(/\s+/g, " ");
    expect(login).toContain(
      'identifier.includes("@") ? await signInWithEmail(identifier, password) : await signInWithUsername(identifier, password)',
    );
    expect(login).toContain('"Invalid sign-in details"');
    expect(read(dir, "components", "routes", "login", "login-form.tsx")).toContain("Email or username");
  });

  test("shows the identifier people sign in with as the signed-in name", () => {
    expect(read(panel("prisma"), "lib", "auth", "session.ts")).toContain("return user.email;");
    expect(read(panel("pure-sql", { signIn: { identifiers: ["username", "email"] } }), "lib", "auth", "session.ts")).toContain(
      "return user.displayUsername || user.username || user.email;",
    );
    const withoutDisplayUsername = { signIn: { identifiers: ["username"] }, models: { user: { fields: { displayUsername: null } } } };
    expect(read(panel("pure-sql", withoutDisplayUsername), "lib", "auth", "session.ts")).toContain("return user.username || user.email;");
  });

  test("keeps the database URL and signing secret init checked the database with", () => {
    const env = read(panel("pure-sql", {}, { ".env": 'DATABASE_URL="file:./mine.db"\nBETTER_AUTH_SECRET=from-the-first-run\n' }), ".env");

    expect(env).toContain('DATABASE_URL="file:./mine.db"');
    expect(env).toContain("BETTER_AUTH_SECRET=from-the-first-run");
  });

  test.each([
    ["prisma", { signIn: { identifiers: ["email"] } }],
    ["prisma", { signIn: { identifiers: ["email", "username"] } }],
    ["pure-sql", { signIn: { identifiers: ["username"] } }],
    ["pure-sql", { signIn: { identifiers: ["username", "email"] }, models: { user: { fields: { displayUsername: null } } } }],
  ] as const)("type-checks its auth code against Better Auth's own types (%s, %j)", (orm, overrides) => {
    expect(typeCheckBetterAuth(panel(orm, overrides))).toBe("");
  });
});
