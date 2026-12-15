import { code } from "ts-poet";
import { BetterAuthConfig, SignInIdentifier } from "../../../src/shared/design-config";

// lib/auth/* of a Better Auth panel, next to lib/auth/better-auth.ts. They keep the names the rest
// of the panel already imports from an environment-based panel (getSession, requireAuth,
// requireAuthResponse, AuthError), so pages, tRPC and route handlers don't change between modes.

// The name the panel shows for the signed-in user: what they sign in with, as they typed it.
// `withDisplayUsername` is false when AUTH.config.models.user.fields.displayUsername is null.
function displayNameExpression(identifiers: readonly SignInIdentifier[], withDisplayUsername: boolean): string {
  if (identifiers[0] !== "username") return "user.email";
  return withDisplayUsername ? "user.displayUsername || user.username || user.email" : "user.username || user.email";
}

/**
 * lib/auth/access.ts: the panel's access rule (AUTH.config.access in acaraje-design.json). It fails
 * closed: a missing value, any other value, or the same value in another case is denied.
 */
export const writePanelAccess = (access: BetterAuthConfig["access"]) => code`
/** Users may use the panel only when this field holds exactly one of these values. */
export const PANEL_ACCESS = {
  field: ${JSON.stringify(access.field)},
  allowedValues: ${JSON.stringify(access.allowedValues)} as readonly string[],
};

/** The error code Better Auth answers with when an account without access tries to sign in. */
export const PANEL_ACCESS_DENIED = "PANEL_ACCESS_DENIED";

export function hasPanelAccess(user: Record<string, unknown> | null | undefined): boolean {
  const value = user?.[PANEL_ACCESS.field];
  return typeof value === "string" && PANEL_ACCESS.allowedValues.includes(value);
}
`;

export const writeBetterAuthSession = (identifiers: readonly SignInIdentifier[], withDisplayUsername = true) => code`
import { headers } from "next/headers";
import { hasPanelAccess } from "./access";
import { auth } from "./better-auth";

/** The signed-in user as the panel uses it. */
export interface PanelSession {
  userId: string;
  /** Better Auth's id for this sign-in: a new one each time the user signs in. */
  sessionId: string;
  /** What the topbar shows: the identifier the user signs in with. */
  username: string;
  /** Whether the user's access field holds an allowed value right now (read on every request). */
  hasAccess: boolean;
}

export type AuthUser = typeof auth.$Infer.Session.user;

export function displayName(user: AuthUser): string {
  return ${displayNameExpression(identifiers, withDisplayUsername)};
}

/**
 * The session behind these request headers, or null when there is none or it expired. Better Auth
 * reads the session and its user from the database, so a changed access value applies at once.
 */
export async function getSessionFromHeaders(requestHeaders: Headers): Promise<PanelSession | null> {
  const result = await auth.api.getSession({ headers: requestHeaders });
  if (!result) return null;
  return {
    userId: String(result.user.id),
    sessionId: String(result.session.id),
    username: displayName(result.user),
    hasAccess: hasPanelAccess(result.user),
  };
}

/** Server Components / Route Handlers: the current request's session. */
export async function getSession(): Promise<PanelSession | null> {
  return getSessionFromHeaders(await headers());
}
`;

export const writeBetterAuthRequireAuth = () => code`
import { NextResponse } from "next/server";
import { getSession, type PanelSession } from "./session";

/** 401: nobody is signed in (or the session expired). 403: the user may not use the panel. */
export class AuthError extends Error {
  constructor(
    message = "Unauthorized",
    public status: 401 | 403 = 401,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/** The current session, when its user may use the panel; throws AuthError otherwise. */
export async function requireAuth(): Promise<PanelSession> {
  const session = await getSession();
  if (!session) throw new AuthError();
  if (!session.hasAccess) throw new AuthError("Forbidden", 403);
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
export { PANEL_ACCESS, PANEL_ACCESS_DENIED, hasPanelAccess } from "./access";
export { getSession, getSessionFromHeaders, type PanelSession } from "./session";
export { requireAuth, requireAuthResponse, AuthError } from "./require-auth";
`;
