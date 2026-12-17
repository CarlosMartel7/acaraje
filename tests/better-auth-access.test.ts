import fs from "fs";
import os from "os";
import path from "path";

import { validateBetterAuth } from "../src/auth/validate";
import { generateAuth } from "../src/steps/generate-auth";
import { generateConfigFiles } from "../src/steps/generate-config-files";
import { PRISMA_STANDARD, authConfig, cleanupSchemas, parse } from "./helpers/better-auth-fixtures";
import { loadGeneratedModule } from "./helpers/generated-module";

// Runs the access-rule code a Better Auth panel ships (lib/auth/access.ts, session.ts,
// require-auth.ts, proxy.ts and the login/session routes) with Next.js and Better Auth replaced by
// small stand-ins, so each decision is checked by behavior rather than by matching text.

const tmpDirs: string[] = [];
afterAll(() => {
  cleanupSchemas();
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function panel(allowedValues = ["ADMIN", "EDITOR"]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-ba-access-"));
  tmpDirs.push(dir);
  const result = validateBetterAuth(authConfig({ access: { field: "role", allowedValues } }), parse(PRISMA_STANDARD, "prisma"), { orm: "prisma" });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  generateAuth(dir, { resolved: result.resolved, orm: "prisma", panelName: "Acaraje" });
  generateConfigFiles("Acaraje", "postgresql", "minio", false, "", "", "rest", dir, result.resolved);
  return dir;
}

// next/server, reduced to what the generated code reads back.
class FakeResponse {
  constructor(
    public body: unknown,
    public status = 200,
    public redirectTo?: string,
  ) {}
  static json(body: unknown, init?: { status?: number }) {
    return new FakeResponse(body, init?.status ?? 200);
  }
  static redirect(url: URL) {
    return new FakeResponse(null, 307, url.toString());
  }
  static next() {
    return new FakeResponse(null, 200);
  }
}
const nextServer = { NextResponse: FakeResponse, NextRequest: class {} };

type User = { id: string; email: string; role?: unknown };
// Better Auth's getSession, answering with the given user (null: no session, or an expired one).
const authWith = (user: User | null) => ({
  auth: { api: { getSession: jest.fn(async () => (user ? { user, session: { id: `session-of-${user.id}` } } : null)) } },
});

describe("Accounts", () => {
  test("public registration cannot grant a panel role", () => {
    const config = authConfig({ registration: { accessValue: "ADMIN" } });
    expect(validateBetterAuth(config, parse(PRISMA_STANDARD, "prisma"), { orm: "prisma" }).ok).toBe(false);
  });

  test("sessions expose no token and revocation is scoped to the selected user", async () => {
    const store = {
      listSessions: jest.fn(async () => [{ id: "a", token: "private", expiresAt: new Date(), userAgent: "Browser" }]),
      deleteSession: jest.fn(),
    };
    const accounts = loadGeneratedModule(panel(), "lib/auth/accounts.ts", {
      "./better-auth": { auth: { $context: { internalAdapter: store } } },
      "./require-auth": { requireAuth: async () => ({ userId: "root" }) },
    });
    expect(await accounts.sessions("user")).toEqual([{ id: "a", expires: expect.any(String), device: "Browser" }]);
    await accounts.revoke("user", "someone-else");
    expect(store.deleteSession).not.toHaveBeenCalled();
    await accounts.revoke("user", "a");
    expect(store.deleteSession).toHaveBeenCalledWith("private");
    await expect(accounts.remove("root")).rejects.toThrow("own account");
  });

  test("account operations reject requests without a panel session before reading data", async () => {
    const accounts = loadGeneratedModule(panel(), "lib/auth/accounts.ts", {
      "./better-auth": {},
      "./require-auth": { requireAuth: async () => { throw new Error("Forbidden"); } },
    });
    for (const call of [() => accounts.users(""), () => accounts.save(new FormData()), () => accounts.remove("1"),
      () => accounts.sessions("1"), () => accounts.revoke("1"), () => accounts.userLabel("1")]) {
      await expect(call()).rejects.toThrow("Forbidden");
    }
  });
});

describe("lib/auth/access.ts", () => {
  const { hasPanelAccess, PANEL_ACCESS } = loadGeneratedModule(panel(), "lib/auth/access.ts");

  test("lets in only users whose access field holds exactly one allowed value", () => {
    expect(PANEL_ACCESS).toEqual({ field: "role", allowedValues: ["ADMIN", "EDITOR"] });
    expect(hasPanelAccess({ role: "ADMIN" })).toBe(true);
    expect(hasPanelAccess({ role: "EDITOR" })).toBe(true);
  });

  test("fails closed for a missing, different, differently-cased or non-text value", () => {
    for (const role of [undefined, null, "", "MEMBER", "admin", " ADMIN", ["ADMIN"], 1]) {
      expect(hasPanelAccess({ role })).toBe(false);
    }
    expect(hasPanelAccess(null)).toBe(false);
    expect(hasPanelAccess(undefined)).toBe(false);
  });
});

describe("requireAuth", () => {
  function requireAuthFor(user: User | null) {
    const dir = panel();
    return loadGeneratedModule(dir, "lib/auth/require-auth.ts", {
      "next/server": nextServer,
      "next/headers": { headers: async () => new Headers() },
      "./better-auth": authWith(user),
    });
  }

  test("401 without a session, 403 without access, the session with access", async () => {
    const none = requireAuthFor(null);
    await expect(none.requireAuth()).rejects.toMatchObject({ status: 401, message: "Unauthorized" });

    const member = requireAuthFor({ id: "2", email: "m@example.com", role: "MEMBER" });
    await expect(member.requireAuth()).rejects.toMatchObject({ status: 403, message: "Forbidden" });
    const denied = await member.requireAuthResponse();
    expect(denied.error).toMatchObject({ status: 403, body: { error: "Forbidden" } });

    const admin = requireAuthFor({ id: "1", email: "root@example.com", role: "ADMIN" });
    await expect(admin.requireAuth()).resolves.toEqual({ userId: "1", sessionId: "session-of-1", username: "root@example.com", hasAccess: true });
  });
});

describe("proxy.ts", () => {
  function proxyFor(user: User | null) {
    return loadGeneratedModule(panel(), "proxy.ts", {
      "next/server": nextServer,
      "next/headers": { headers: async () => new Headers() },
      "./better-auth": authWith(user),
    }).proxy as (request: unknown) => Promise<FakeResponse>;
  }
  const request = (pathname: string) => ({ nextUrl: new URL(`http://localhost${pathname}`), url: `http://localhost${pathname}`, headers: new Headers() });

  test("rejects every protected API call without a session or without access", async () => {
    for (const pathname of ["/api/crud/User", "/api/stats", "/api/trpc/stats.get"]) {
      expect((await proxyFor(null)(request(pathname))).status).toBe(401);
      expect((await proxyFor({ id: "2", email: "m@example.com", role: "MEMBER" })(request(pathname))).status).toBe(403);
      expect((await proxyFor({ id: "1", email: "r@example.com", role: "ADMIN" })(request(pathname))).status).toBe(200);
    }
  });

  test("sends pages back to login, saying when the account has no access", async () => {
    const anonymous = await proxyFor(null)(request("/acaraje/dashboard"));
    expect(anonymous.redirectTo).toBe("http://localhost/login?next=%2Facaraje%2Fdashboard");

    const member = await proxyFor({ id: "2", email: "m@example.com", role: "MEMBER" })(request("/acaraje/dashboard"));
    expect(member.redirectTo).toBe("http://localhost/login?next=%2Facaraje%2Fdashboard&error=access-denied");
  });

  test("skips the login page only for users with access", async () => {
    expect((await proxyFor({ id: "1", email: "r@example.com", role: "ADMIN" })(request("/login"))).redirectTo).toBe(
      "http://localhost/acaraje/dashboard",
    );
    expect((await proxyFor({ id: "2", email: "m@example.com", role: "MEMBER" })(request("/login"))).redirectTo).toBeUndefined();
  });

  test("leaves Better Auth's endpoints and the auth routes to themselves", async () => {
    const getSession = jest.fn();
    const proxy = loadGeneratedModule(panel(), "proxy.ts", {
      "next/server": nextServer,
      "next/headers": { headers: async () => new Headers() },
      "./better-auth": { auth: { api: { getSession } } },
    }).proxy;
    expect((await proxy(request("/api/auth/sign-in/email"))).status).toBe(200);
    expect(getSession).not.toHaveBeenCalled();
  });
});

describe("app/api/auth routes", () => {
  test("the login route turns Better Auth's refusal into 403, and never says which accounts exist", async () => {
    const isAPIError = (error: unknown) => error instanceof Error && "statusCode" in error;
    const refuse = (statusCode: number, code: string) => Object.assign(new Error(code), { statusCode, body: { code } });
    const loginWith = (failure: Error) => {
      const betterAuth = {
        auth: {
          api: {
            signInEmail: async () => {
              throw failure;
            },
          },
        },
      };
      return loadGeneratedModule(panel(), "app/api/auth/login/route.ts", {
        "next/server": nextServer,
        "next/headers": { headers: async () => new Headers() },
        "better-auth/api": { isAPIError },
        "@/lib/auth/better-auth": betterAuth,
        "./better-auth": betterAuth,
      }).POST;
    };
    const post = { json: async () => ({ identifier: "m@example.com", password: "member password" }) };

    const denied = await loginWith(refuse(403, "PANEL_ACCESS_DENIED"))(post);
    expect(denied).toMatchObject({ status: 403, body: { error: "This account doesn't have access to the panel." } });

    const wrong = await loginWith(refuse(401, "INVALID_EMAIL_OR_PASSWORD"))(post);
    expect(wrong).toMatchObject({ status: 401, body: { error: "Invalid email or password" } });
  });

  test("the session route answers 403 for a user without access", async () => {
    const sessionRoute = (user: User | null) =>
      loadGeneratedModule(panel(), "app/api/auth/session/route.ts", {
        "next/server": nextServer,
        "next/headers": { headers: async () => new Headers() },
        "./better-auth": authWith(user),
      }).GET;

    expect(await sessionRoute(null)()).toMatchObject({ status: 401 });
    expect(await sessionRoute({ id: "2", email: "m@example.com", role: "MEMBER" })()).toMatchObject({ status: 403 });
    expect(await sessionRoute({ id: "1", email: "r@example.com", role: "ADMIN" })()).toMatchObject({
      status: 200,
      body: { authenticated: true, username: "r@example.com" },
    });
  });
});

describe("lib/auth/better-auth.ts", () => {
  test("refuses to create a session for an account without access, whichever endpoint signs it in", () => {
    const auth = fs.readFileSync(path.join(panel(), "lib", "auth", "better-auth.ts"), "utf-8");

    expect(auth).toMatch(/databaseHooks: \{\s+session: \{\s+create: \{/);
    expect(auth).toContain("if (!hasPanelAccess(user))");
    expect(auth).toContain('new APIError("FORBIDDEN", {');
    expect(auth).toContain("code: PANEL_ACCESS_DENIED");
  });
});
