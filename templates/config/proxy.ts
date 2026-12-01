import { code, imp } from "ts-poet";

const NextRequest = imp("NextRequest@next/server")
const NextResponse = imp("NextResponse@next/server")
const SESSION_COOKIE = imp("SESSION_COOKIE@@/lib/auth/session-token")
const verifySessionToken = imp("verifySessionToken@@/lib/auth/session-token")
const tryGetAuthSecret = imp("tryGetAuthSecret@@/lib/auth/config")

/**
 * The generated app's auth guard, run by Next.js before every matched request. Next 16 renamed
 * Middleware to Proxy: the file is proxy.ts and the handler is exported as \`proxy\`.
 *
 * @param projectName the sanitized project name — see `templates/lib/acaraje-routes.ts`.
 */
export const writeProxy = (projectName: string) => code`
const LOGIN_PATH = "/login";
const ACARAJE_BASE = "/${projectName}";

function isAuthApi(pathname: string): boolean {
  return (
    pathname === "/api/auth/login" ||
    pathname === "/api/auth/logout" ||
    pathname === "/api/auth/session" ||
    pathname.startsWith("/api/auth/")
  );
}

function isProtectedPage(pathname: string): boolean {
  return pathname === ACARAJE_BASE || pathname.startsWith(\`\${ACARAJE_BASE}/\`);
}

function isProtectedApi(pathname: string): boolean {
  return pathname.startsWith("/api/") && !isAuthApi(pathname);
}

export async function proxy(request: ${NextRequest}) {
  const { pathname } = request.nextUrl;
  const secret = ${tryGetAuthSecret}();
  const token = request.cookies.get(${SESSION_COOKIE})?.value;
  const session = secret ? await ${verifySessionToken}(token, secret) : null;

  if (pathname === LOGIN_PATH) {
    if (session) {
      return ${NextResponse}.redirect(new URL(\`\${ACARAJE_BASE}/dashboard\`, request.url));
    }
    return ${NextResponse}.next();
  }

  if (isProtectedApi(pathname)) {
    if (!session) {
      return ${NextResponse}.json({ error: "Unauthorized" }, { status: 401 });
    }
    return ${NextResponse}.next();
  }

  if (isProtectedPage(pathname)) {
    if (!session) {
      const loginUrl = new URL(LOGIN_PATH, request.url);
      loginUrl.searchParams.set("next", pathname);
      return ${NextResponse}.redirect(loginUrl);
    }
    return ${NextResponse}.next();
  }

  return ${NextResponse}.next();
}

// Next.js requires this matcher array to be statically analyzable string literals — it can't
// reference the ACARAJE_BASE const above, so the project name is inlined directly here too.
export const config = {
  matcher: ["/login", "/${projectName}/:path*", "/api/:path*"],
}
`;

export default writeProxy;

/**
 * proxy.ts of a Better Auth panel: the same routing as writeProxy, with the session checked by
 * Better Auth against the database on every matched request. Next 16 runs Proxy on Node.js, so it
 * can reach the database.
 *
 * @param projectName the sanitized project name — see `templates/lib/acaraje-routes.ts`.
 */
export const writeBetterAuthProxy = (projectName: string) => code`
import { NextRequest, NextResponse } from "next/server";
import { getSessionFromHeaders } from "@/lib/auth/session";

const LOGIN_PATH = "/login";
const ACARAJE_BASE = "/${projectName}";

// Better Auth's endpoints and the panel's login, logout and session routes check the session
// themselves.
function isAuthApi(pathname: string): boolean {
  return pathname.startsWith("/api/auth/");
}

function isProtectedPage(pathname: string): boolean {
  return pathname === ACARAJE_BASE || pathname.startsWith(\`\${ACARAJE_BASE}/\`);
}

function isProtectedApi(pathname: string): boolean {
  return pathname.startsWith("/api/") && !isAuthApi(pathname);
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isAuthApi(pathname)) return NextResponse.next();

  const session = await getSessionFromHeaders(request.headers);

  if (pathname === LOGIN_PATH) {
    // Only a user who may use the panel skips the login page; anyone else can sign in as another.
    if (session?.hasAccess) {
      return NextResponse.redirect(new URL(\`\${ACARAJE_BASE}/dashboard\`, request.url));
    }
    return NextResponse.next();
  }

  if (isProtectedApi(pathname)) {
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!session.hasAccess) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.next();
  }

  if (isProtectedPage(pathname)) {
    if (!session?.hasAccess) {
      const loginUrl = new URL(LOGIN_PATH, request.url);
      loginUrl.searchParams.set("next", pathname);
      if (session) loginUrl.searchParams.set("error", "access-denied");
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  return NextResponse.next();
}

// Next.js requires this matcher array to be statically analyzable string literals, so the project
// name is inlined here too.
export const config = {
  matcher: ["/login", "/${projectName}/:path*", "/api/:path*"],
}
`;
