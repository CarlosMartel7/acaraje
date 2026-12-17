import { accountActions, accountsPage, accountList, enrollmentPage } from "../../templates/lib/auth/accounts"
import { sanitizeProjectName } from "./generate-folders"
import fs from 'fs'
import path from 'path'
import writeAuthConfig from '../../templates/lib/auth/config'
import writeAuthCredentials from '../../templates/lib/auth/credentials'
import writeAuthIndex from '../../templates/lib/auth/index'
import writeAuthRequireAuth from '../../templates/lib/auth/require-auth'
import writeAuthSession from '../../templates/lib/auth/session'
import writeAuthSessionToken from '../../templates/lib/auth/session-token'
import writeAuthLoginRoute from '../../templates/api/auth/login/route'
import writeAuthLogoutRoute from '../../templates/api/auth/logout/route'
import writeAuthSessionRoute from '../../templates/api/auth/session/route'
import writeBetterAuthServer from '../../templates/lib/auth/better-auth'
import {
  writeBetterAuthIndex,
  writeBetterAuthRequireAuth,
  writeBetterAuthSession,
  writePanelAccess,
} from '../../templates/lib/auth/better-auth-panel'
import {
  writeBetterAuthHandlerRoute,
  writeBetterAuthLoginRoute,
  writeBetterAuthLogoutRoute,
  writeBetterAuthSessionRoute,
} from '../../templates/api/auth/better-auth'
import writeAuthScript from '../../templates/scripts/acaraje-auth'
import { ResolvedBetterAuth } from '../auth/validate'

// scripts/acaraje-auth.ts, relative to the project root (also run by acaraje init).
const AUTH_SCRIPT = path.join("scripts", "acaraje-auth.ts")

// What a Better Auth panel's sign-in is generated from (see src/auth/validate.ts).
// lib/auth and app/api/auth of a Better Auth panel. None of the environment-based files
// (config.ts, credentials.ts, session-token.ts) are written: nothing reads ACARAJE_ADMIN_* here.
function generateBetterAuth(baseDir: string, { resolved, orm, panelName }: BetterAuthGeneration): void {
  const identifiers = resolved.config.signIn.identifiers
  const files: Record<string, { toString(): string }> = {
    [path.join("lib", "auth", "better-auth.ts")]: writeBetterAuthServer(resolved, orm),
    [path.join("lib", "auth", "access.ts")]: writePanelAccess(resolved.config.access),
    [path.join("lib", "auth", "session.ts")]: writeBetterAuthSession(identifiers, Boolean(resolved.fields.user.displayUsername)),
    [path.join("lib", "auth", "require-auth.ts")]: writeBetterAuthRequireAuth(),
    [path.join("lib", "auth", "index.ts")]: writeBetterAuthIndex(),
    [path.join("app", "api", "auth", "[...all]", "route.ts")]: writeBetterAuthHandlerRoute(),
    [path.join("app", "api", "auth", "login", "route.ts")]: writeBetterAuthLoginRoute(identifiers),
    [path.join("app", "api", "auth", "logout", "route.ts")]: writeBetterAuthLogoutRoute(),
    [path.join("app", "api", "auth", "session", "route.ts")]: writeBetterAuthSessionRoute(),
    ...(panelName ? {
      "lib/auth/accounts.ts": accountActions(resolved),
      "components/user-list.tsx": accountList,
      ["app/" + sanitizeProjectName(panelName) + "/accounts/page.tsx"]: accountsPage(resolved),
      "app/accept-invite/page.tsx": enrollmentPage(resolved, true),
      ...(resolved.config.registration ? { "app/register/page.tsx": enrollmentPage(resolved, false) } : {}),
    } : {}),
    [AUTH_SCRIPT]: writeAuthScript(resolved, orm),
  }
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(baseDir, file)), { recursive: true })
    fs.writeFileSync(path.join(baseDir, file), content.toString())
  }
}

export type BetterAuthGeneration = { panelName?: string; resolved: ResolvedBetterAuth; orm: "prisma" | "pure-sql" }

export function generateAuth(baseDir: string = process.cwd(), betterAuth?: BetterAuthGeneration): void {
  const authLibDir = path.join(baseDir, "lib", "auth")
  fs.mkdirSync(authLibDir, { recursive: true })

  if (betterAuth) {
    generateBetterAuth(baseDir, betterAuth)
    return
  }

  const libFiles: Record<string, typeof writeAuthConfig> = {
    "config.ts": writeAuthConfig,
    "credentials.ts": writeAuthCredentials,
    "index.ts": writeAuthIndex,
    "require-auth.ts": writeAuthRequireAuth,
    "session.ts": writeAuthSession,
    "session-token.ts": writeAuthSessionToken,
  }
  for (const [fileName, code] of Object.entries(libFiles)) {
    fs.writeFileSync(path.join(authLibDir, fileName), code.toString())
  }

  const authApiDir = path.join(baseDir, "app", "api", "auth")
  const routeFiles: Record<string, typeof writeAuthLoginRoute> = {
    login: writeAuthLoginRoute,
    logout: writeAuthLogoutRoute,
    session: writeAuthSessionRoute,
  }
  for (const [routeName, code] of Object.entries(routeFiles)) {
    const routeDir = path.join(authApiDir, routeName)
    fs.mkdirSync(routeDir, { recursive: true })
    fs.writeFileSync(path.join(routeDir, "route.ts"), code.toString())
  }
}
