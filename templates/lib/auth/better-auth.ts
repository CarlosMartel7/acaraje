import { code } from "ts-poet";
import { ResolvedBetterAuth } from "../../../src/auth/validate";
import { BetterAuthModel } from "../../../src/shared/design-config";
import { authFingerprintLine } from "../../../src/auth/fingerprint";

const KYSELY_TYPES = { postgresql: "postgres", mysql: "mysql", sqlite: "sqlite" } as const;

// Prisma exposes the model `Account` as `prisma.account`, and Better Auth's Prisma adapter
// addresses models that way; raw SQL addresses the table by its own name.
export function betterAuthModelName(model: string, orm: "prisma" | "pure-sql"): string {
  return orm === "prisma" ? model.charAt(0).toLowerCase() + model.slice(1) : model;
}

// A TypeScript object literal as a developer would write it: identifier keys unquoted.
export function tsLiteral(value: unknown, depth = 0): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const pad = "  ".repeat(depth + 1);
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return `[\n${value.map((item) => pad + tsLiteral(item, depth + 1)).join(",\n")},\n${"  ".repeat(depth)}]`;
  }
  const entries = Object.entries(value);
  if (!entries.length) return "{}";
  const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));
  return `{\n${entries.map(([name, item]) => `${pad}${key(name)}: ${tsLiteral(item, depth + 1)}`).join(",\n")},\n${"  ".repeat(depth)}}`;
}

/**
 * lib/auth/better-auth.ts in a Better Auth panel: the one Better Auth instance the panel signs in
 * with, configured from acaraje-design.json's AUTH section. `acaraje init` runs it too, through
 * scripts/acaraje-auth.ts, to check the database and create the first administrator, so both always
 * use exactly the same models, fields and password hashing.
 *
 * Public sign-up is off: accounts are created by `acaraje init` (the first administrator) or by
 * the developer. The access field is read-only to Better Auth's endpoints (`input: false`), so no
 * user can grant themselves panel access, and no session is created for an account without it.
 */
export const writeBetterAuthServer = (resolved: ResolvedBetterAuth, orm: "prisma" | "pure-sql") => {
  const { config, fields, provider, idGeneration } = resolved;
  const usesUsername = config.signIn.identifiers.includes("username");

  const model = (name: BetterAuthModel, extra: Record<string, unknown> = {}) => {
    const { username: _username, displayUsername: _displayUsername, ...own } = fields[name];
    return { modelName: betterAuthModelName(config.models[name].model, orm), fields: own, ...extra };
  };
  const options: Record<string, unknown> = {
    emailAndPassword: { enabled: true, disableSignUp: !config.registration, ...(config.registration ? { autoSignIn: false } : {}) },
    user: model("user", {
      additionalFields: { [config.access.field]: { type: "string", required: false, input: false } },
    }),
    session: model("session"),
    account: model("account"),
    verification: model("verification"),
    ...(idGeneration === "default" ? {} : { advanced: { database: { generateId: idGeneration } } }),
  };

  const usernamePlugin = (() => {
    if (!usesUsername) return "";
    const { username, displayUsername } = fields.user;
    const pluginFields = displayUsername ? { username, displayUsername } : { username };
    const pluginOptions = {
      ...(displayUsername ? {} : { displayUsername: false }),
      schema: { user: { fields: pluginFields } },
    };
    return `username(${tsLiteral(pluginOptions, 2)}),\n    `;
  })();

  const imports = [
    `import { betterAuth } from "better-auth";`,
    `import { APIError } from "better-auth/api";`,
    `import { nextCookies } from "better-auth/next-js";`,
    ...(usesUsername ? [`import { username } from "better-auth/plugins";`] : []),
    ...(orm === "prisma"
      ? [`import { prismaAdapter } from "better-auth/adapters/prisma";`, `import { prisma } from "@/lib/prisma";`]
      : [`import { db } from "@/lib/db";`]),
    `import { PANEL_ACCESS_DENIED, hasPanelAccess } from "@/lib/auth/access";`,
  ].join("\n");

  const database =
    orm === "prisma"
      ? `prismaAdapter(prisma, { provider: "${provider}" })`
      : `{ db, type: "${KYSELY_TYPES[provider]}" }`;

  // The options' entries, one level in, so they sit next to `database` and `plugins`.
  const body = tsLiteral(options).slice(1, -1).trim().replace(/,$/, "");

  return code`${authFingerprintLine(resolved, orm)}
${imports}

export const auth = betterAuth({
  database: ${database},
  ${body},
  databaseHooks: {
    ${config.registration ? `user: {
      create: {
        before: async (user, context) => {
          if (context?.path?.startsWith("/sign-up")) {
            return { data: { ...user, [${JSON.stringify(config.access.field)}]: ${JSON.stringify(config.registration.accessValue)} } };
          }
        }
      }
    },` : ""}
    ${config.sharedSessions ? "" : `session: {
      create: {
        // No session for an account that may not use the panel, whichever endpoint signs it in
        // (the panel's login route or Better Auth's own). Without a request context there is no
        // way to look the user up, so that is denied too.
        before: async (session, context) => {
          const user = await context?.context.internalAdapter.findUserById(session.userId);
          if (!hasPanelAccess(user)) {
            throw new APIError("FORBIDDEN", { code: PANEL_ACCESS_DENIED, message: "This account doesn't have access to the panel." });
          }
        },
      },
    },` }
  },
  // nextCookies() must stay last: it sets the session cookie from server actions.
  plugins: [
    ${usernamePlugin}nextCookies(),
  ],
});

export type AuthSession = typeof auth.$Infer.Session;
`;
};

export default writeBetterAuthServer;
