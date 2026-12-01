import { code } from "ts-poet";
import { SignInIdentifier } from "../../../src/shared/design-config";

// lib/auth/* of a Better Auth panel, next to lib/auth/better-auth.ts. They keep the names the rest
// of the panel already imports from an environment-based panel (getSession, requireAuth,
// requireAuthResponse, AuthError), so pages, tRPC and route handlers don't change between modes.

// The name the panel shows for the signed-in user: what they sign in with, as they typed it.
// `withDisplayUsername` is false when AUTH.config.models.user.fields.displayUsername is null.
function displayNameExpression(identifiers: readonly SignInIdentifier[], withDisplayUsername: boolean): string {
  if (identifiers[0] !== "username") return "user.email";
  return withDisplayUsername ? "user.displayUsername || user.username || user.email" : "user.username || user.email";
}

export const writeBetterAuthSession = (identifiers: readonly SignInIdentifier[], withDisplayUsername = true) => code`
import { headers } from "next/headers";
import { auth } from "./better-auth";

/** The signed-in user as the panel uses it. */
export interface PanelSession {
  userId: string;
  /** What the topbar shows: the identifier the user signs in with. */
  username: string;
}

export type AuthUser = typeof auth.$Infer.Session.user;

export function displayName(user: AuthUser): string {
  return ${displayNameExpression(identifiers, withDisplayUsername)};
}

/** The session behind these request headers, checked against the database by Better Auth. */
export async function getSessionFromHeaders(requestHeaders: Headers): Promise<PanelSession | null> {
  const result = await auth.api.getSession({ headers: requestHeaders });
  if (!result) return null;
  return { userId: String(result.user.id), username: displayName(result.user) };
}

/** Server Components / Route Handlers: the current request's session. */
export async function getSession(): Promise<PanelSession | null> {
  return getSessionFromHeaders(await headers());
}
`;

export const writeBetterAuthRequireAuth = () => code`
import { NextResponse } from "next/server";
import { getSession, type PanelSession } from "./session";

export class AuthError extends Error {
  status = 401 as const;
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "AuthError";
  }
}

/** The current session; throws AuthError when there is none. */
export async function requireAuth(): Promise<PanelSession> {
  const session = await getSession();
  if (!session) throw new AuthError();
  return session;
}

/** For route handlers: the session, or the error response to return. */
export async function requireAuthResponse(): Promise<
  { session: PanelSession; error?: undefined } | { session?: undefined; error: NextResponse }
> {
  try {
    return { session: await requireAuth() };
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    return { error: NextResponse.json({ error: error.message }, { status: error.status }) };
  }
}
`;

export const writeBetterAuthIndex = () => code`
export { auth } from "./better-auth";
export { getSession, getSessionFromHeaders, type PanelSession } from "./session";
export { requireAuth, requireAuthResponse, AuthError } from "./require-auth";
`;
