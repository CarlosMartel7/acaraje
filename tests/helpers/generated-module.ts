import fs from "fs";
import path from "path";
import { transformSync } from "@swc/core";

/**
 * Loads a file the generator wrote into `appDir` and runs it as CommonJS, so tests can call the
 * generated code instead of only matching its text. `@/...` imports resolve inside `appDir` (the
 * generated app's tsconfig alias) and relative imports next to the importing file; any module
 * named in `stubs` is replaced by the given object (e.g. "next/server", "@/lib/prisma");
 * everything else goes through Node's `require`. With `jsx: "automatic"`, .tsx files compile against
 * "react/jsx-runtime", as Next compiles them, so a stub of that module renders their elements.
 */
export function loadGeneratedModule(
  appDir: string,
  file: string,
  givenStubs: Record<string, unknown> = {},
  options: { jsx?: "automatic" } = {},
): any {
  const stubs: Record<string, unknown> = { "@/lib/audit/actor": auditActorStub, ...givenStubs };
  const cache = new Map<string, { exports: any }>();

  const resolveFile = (base: string, id: string) => {
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    throw new Error(`Generated module not found: ${id} (looked for ${base})`);
  };

  const load = (filePath: string): any => {
    const cached = cache.get(filePath);
    if (cached) return cached.exports;
    // A JSON import (resolveJsonModule) is its parsed data.
    if (filePath.endsWith(".json")) {
      const json = { exports: JSON.parse(fs.readFileSync(filePath, "utf-8")) };
      cache.set(filePath, json);
      return json.exports;
    }

    const { code } = transformSync(fs.readFileSync(filePath, "utf-8"), {
      filename: filePath,
      jsc: {
        parser: { syntax: "typescript", tsx: filePath.endsWith(".tsx") },
        target: "es2022",
        ...(options.jsx ? { transform: { react: { runtime: options.jsx } } } : {}),
      },
      module: { type: "commonjs" },
    });

    const mod = { exports: {} as any };
    cache.set(filePath, mod);
    const localRequire = (id: string) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      if (id === PARSED_TRIGGERS && !fs.existsSync(path.join(appDir, "lib", "parsed-triggers.ts"))) return notInspectedTriggers;
      if (id.startsWith("@/")) return load(resolveFile(path.join(appDir, id.slice(2)), id));
      if (id.startsWith(".")) return load(resolveFile(path.resolve(path.dirname(filePath), id), id));
      return require(id);
    };
    new Function("require", "module", "exports", code)(localRequire, mod, mod.exports);
    return mod.exports;
  };

  return load(path.join(appDir, file));
}

const PARSED_TRIGGERS = "@/lib/parsed-triggers";

/**
 * The trigger catalog of output generated without the triggers step (generateCRUD alone): never
 * inspected, as generateTriggers first writes it. Used only when the file is missing, so a catalog
 * a test records (tests/audit-db, tests/trigger-db) is read as written.
 */
const notInspectedTriggers = { parsedTriggers: { status: "unavailable", reason: "The database's trigger catalog hasn't been read yet." } };

/** The account every generated handler records as its actor in tests. */
export const TEST_ACTOR = "test-admin";

/**
 * "@/lib/audit/actor" without a Next.js request: every change is made by TEST_ACTOR. Loaded by
 * default (the real module reads the session through next/headers); pass your own to override.
 */
export const auditActorStub = {
  auditActor: (session: { username: string; userId?: string }) => (session.userId ? `${session.username} (${session.userId})` : session.username),
  panelAuditContext: async (action: string) => ({ action, actor: TEST_ACTOR }),
};

/** Minimal "next/server" for calling generated route handlers outside Next.js. */
export const nextServerStub = {
  NextResponse: {
    json: (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({ status: init?.status ?? 200, body, ...(init?.headers && Object.keys(init.headers).length > 0 ? { headers: init.headers } : {}) }),
  },
};

/** Minimal "@trpc/server" error, carrying the tRPC code the handlers throw with. */
export class TRPCErrorStub extends Error {
  code: string;
  cause?: unknown;
  constructor(opts: { code: string; message?: string; cause?: unknown }) {
    super(opts.message);
    this.code = opts.code;
    if (opts.cause !== undefined) this.cause = opts.cause;
  }
}

/** Minimal "@/server/trpc/init" for calling generated tRPC handlers directly. */
export const trpcInitStub = {
  internalError: (err: unknown) => {
    throw err;
  },
};

/**
 * "@/server/trpc/init" with a procedure builder that keeps each resolver and its input schema, so
 * a generated router's procedures can be called directly: `procedure.call(rawInput)`.
 */
export function trpcRouterStub() {
  type Resolver = (opts: { input: unknown; ctx: unknown }) => unknown;
  const procedure = (schema: { parse(value: unknown): unknown } | undefined, resolve: Resolver) => ({
    call: async (raw?: unknown) => resolve({ input: schema ? schema.parse(raw) : undefined, ctx: {} }),
  });
  const builder = {
    input: (schema: { parse(value: unknown): unknown }) => ({
      query: (resolve: Resolver) => procedure(schema, resolve),
      mutation: (resolve: Resolver) => procedure(schema, resolve),
    }),
    query: (resolve: Resolver) => procedure(undefined, resolve),
    mutation: (resolve: Resolver) => procedure(undefined, resolve),
  };
  return {
    router: (procedures: Record<string, unknown>) => procedures,
    protectedProcedure: builder,
    internalError: (err: unknown) => {
      throw err;
    },
  };
}
