import { code } from "ts-poet";
import { SignInIdentifier } from "../../../src/shared/design-config";

// app/api/auth/* of a Better Auth panel. Better Auth's own endpoints are served from
// [...all]; login, logout and session are the routes the panel's login form and topbar call, the
// same in both sign-in modes. Next.js matches those static routes before the catch-all.

/** app/api/auth/[...all]/route.ts: Better Auth's endpoints. Sign-up is disabled in its config. */
export const writeBetterAuthHandlerRoute = () => code`
import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth/better-auth";

export const { GET, POST } = toNextJsHandler(auth);
`;

const IDENTIFIER_LABELS: Record<string, string> = {
  email: "email",
  username: "username",
  "email,username": "email or username",
  "username,email": "username or email",
};

export const identifierLabel = (identifiers: readonly SignInIdentifier[]) => IDENTIFIER_LABELS[identifiers.join(",")];

/**
 * app/api/auth/login/route.ts: signs in with the configured identifiers. With both, an identifier
 * containing "@" is an email. Better Auth sets the session cookie (nextCookies), and every failure
 * gets the same answer so the response never tells which accounts exist.
 */
export const writeBetterAuthLoginRoute = (identifiers: readonly SignInIdentifier[]) => {
  const emailOnly = !identifiers.includes("username");
  const usernameOnly = !identifiers.includes("email");
  const signIn = emailOnly
    ? "await signInWithEmail(identifier, password)"
    : usernameOnly
      ? "await signInWithUsername(identifier, password)"
      : 'identifier.includes("@") ? await signInWithEmail(identifier, password) : await signInWithUsername(identifier, password)';
  const label = identifierLabel(identifiers);
  const capitalized = label.charAt(0).toUpperCase() + label.slice(1);

  return code`
import { headers } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { isAPIError } from "better-auth/api";
import { PANEL_ACCESS_DENIED } from "@/lib/auth/access";
import { auth } from "@/lib/auth/better-auth";
import { hasPanelAccess } from "@/lib/auth/access";
import { displayName } from "@/lib/auth/session";

const INVALID_CREDENTIALS = "${identifiers.length > 1 ? "Invalid sign-in details" : `Invalid ${label} or password`}";
${emailOnly ? "" : `
async function signInWithUsername(username: string, password: string) {
  return auth.api.signInUsername({ body: { username, password }, headers: await headers() });
}
`}${usernameOnly ? "" : `
async function signInWithEmail(email: string, password: string) {
  return auth.api.signInEmail({ body: { email, password }, headers: await headers() });
}
`}
export async function POST(request: NextRequest) {
  let body: { identifier?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const identifier = typeof body.identifier === "string" ? body.identifier.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!identifier || !password) {
    return NextResponse.json({ error: "${capitalized} and password are required" }, { status: 400 });
  }

  try {
    const result = ${signIn};
    if (!result) return NextResponse.json({ error: INVALID_CREDENTIALS }, { status: 401 });
    if (!hasPanelAccess(result.user)) return NextResponse.json({ error: "This account doesn't have access to the panel." }, { status: 403 });
    return NextResponse.json({ ok: true, username: displayName(result.user) });
  } catch (error) {
    if (!isAPIError(error)) throw error;
    // Only reached with the right password: Better Auth refused the session (lib/auth/better-auth.ts).
    if (error.body?.code === PANEL_ACCESS_DENIED) {
      return NextResponse.json({ error: "This account doesn't have access to the panel." }, { status: 403 });
    }
    if (error.statusCode === 429) {
      return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
    }
    return NextResponse.json({ error: INVALID_CREDENTIALS }, { status: 401 });
  }
}
`;
};

/** app/api/auth/logout/route.ts: ends the Better Auth session and clears its cookie. */
export const writeBetterAuthLogoutRoute = () => code`
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/better-auth";

export async function POST() {
  try {
    await auth.api.signOut({ headers: await headers() });
  } catch {
    // Already signed out: there is nothing to end.
  }
  return NextResponse.json({ ok: true });
}
`;

/** app/api/auth/session/route.ts: who is signed in, in the shape the panel already reads. */
export const writeBetterAuthSessionRoute = () => code`
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  if (!session.hasAccess) {
    return NextResponse.json({ authenticated: false, error: "Forbidden" }, { status: 403 });
  }
  return NextResponse.json({ authenticated: true, username: session.username });
}
`;
