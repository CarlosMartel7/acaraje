import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

import writeGlobalTypes from "../../templates/config/global.d";
import { writeFieldMappings } from "../../templates/lib/crud/field-mappings";

const ROOT = path.join(__dirname, "..", "..");
const TSC = path.join(ROOT, "node_modules", ".bin", "tsc");
const STUBS_DIR = ".acaraje-type-check";

/**
 * The target generated code is checked at. Panels compile with target es5 (their TypeScript 5, and
 * update-schema never changes an existing panel's tsconfig.json), but this repository's
 * TypeScript 7 accepts nothing below ES2015. ES2015 still refuses syntax from ES2016 on, such as
 * ** on bigint, which would fail a panel's `next build`.
 */
const PANEL_CHECK_TARGET = "ES2015";

/**
 * Type-checks the schema-dependent code `acaraje init` and `acaraje update-schema` generate in a
 * panel (`dir`): the CRUD routes (REST) or crud router and handlers (tRPC), the seed endpoints and
 * the lib/seeder code they use, lib/crud, lib/export, lib/import, the export and import routes, lib/parsed-schema.ts
 * and, when present, the trigger inspection files and the Triggers pages' endpoints. Compiled with the repository's own `tsc` in strict mode against the real
 * Kysely, zod and fflate types; only what the CLI repository doesn't install — Next.js, tRPC and the
 * database clients — is stubbed, by its public shape. Returns "" when the compiler exits cleanly,
 * its diagnostics (or a note about the exit code) when it fails, and throws when it can't start.
 *
 * A full `next build` needs the panel's whole dependency tree, so this is the check the test
 * suite can always run.
 */
export function typeCheckPanel(dir: string): string {
  const stubs = path.join(dir, STUBS_DIR);
  fs.mkdirSync(stubs, { recursive: true });
  fs.writeFileSync(path.join(stubs, "global.d.ts"), writeGlobalTypes().toString());
  fs.writeFileSync(
    path.join(stubs, "next-server.d.ts"),
    `export declare class NextRequest extends Request {}
export declare class NextResponse extends Response {
  static json(body: unknown, init?: ResponseInit): NextResponse;
}
`,
  );
  // The export and import routes check the session themselves (lib/auth/require-auth.ts reads the cookie).
  fs.writeFileSync(
    path.join(stubs, "next-headers.d.ts"),
    `export declare function cookies(): Promise<{ get(name: string): { name: string; value: string } | undefined }>;\n`,
  );
  // lib/db.ts and lib/prisma.ts export these clients; the real ones need a database driver or a
  // generated Prisma client. Prisma's delegates are reached by model name, hence the index type.
  fs.writeFileSync(path.join(stubs, "db.d.ts"), `export declare const db: import("kysely").Kysely<any>;\n`);
  fs.writeFileSync(path.join(stubs, "prisma.d.ts"), `export declare const prisma: import("@prisma/client").PrismaClient;\n`);
  // The Prisma REST routes type the request body with the generated client's input types, which
  // exist once per model; declare them for every model the panel has routes for. Data Import also
  // writes Prisma's null sentinels (Prisma.DbNull).
  const crudDir = path.join(dir, "app", "api", "crud");
  const models = fs.existsSync(crudDir) ? fs.readdirSync(crudDir).filter((name) => fs.statSync(path.join(crudDir, name)).isDirectory()) : [];
  fs.writeFileSync(
    path.join(stubs, "prisma-client.d.ts"),
    `${PRISMA_CLIENT_TYPES}export declare namespace Prisma {\n  type TransactionClient = ${TRANSACTION_CLIENT};\n  const DbNull: unknown;\n  const JsonNull: unknown;\n${models
      .map((model) => `  type ${model}UncheckedCreateInput = Record<string, unknown>;\n  type ${model}UncheckedUpdateInput = Record<string, unknown>;\n`)
      .join("")}}\n`,
  );
  fs.writeFileSync(
    path.join(stubs, "trpc-server.d.ts"),
    `export declare class TRPCError extends Error {
  constructor(opts: { code: string; message?: string; cause?: unknown });
  code: string;
}
`,
  );
  // server/trpc/init.ts's procedure builder, reduced to what the crud router uses.
  fs.writeFileSync(
    path.join(stubs, "trpc-init.d.ts"),
    `type Resolver<I> = (opts: { input: I; ctx: unknown }) => unknown;
type Procedure = {
  input<S extends import("zod").ZodType>(schema: S): {
    query(resolver: Resolver<import("zod").infer<S>>): unknown;
    mutation(resolver: Resolver<import("zod").infer<S>>): unknown;
  };
  query(resolver: Resolver<undefined>): unknown;
  mutation(resolver: Resolver<undefined>): unknown;
};
export declare const router: (procedures: Record<string, unknown>) => unknown;
export declare const protectedProcedure: Procedure;
export declare function internalError(err: unknown, fallback: string): never;
`,
  );

  // The seeder's value generators only call into faker by preset path.
  fs.writeFileSync(path.join(stubs, "faker.d.ts"), `export declare const faker: any;\n`);

  // The file route checks the session through lib/auth, which isn't part of the storage code.
  fs.writeFileSync(
    path.join(stubs, "lib-auth.d.ts"),
    `export declare function requireAuthResponse(): Promise<{ session: unknown; error?: undefined } | { session?: undefined; error: Response }>;\n`,
  );
  // lib/audit/actor.ts reads the session; a check of the CRUD code alone has no lib/auth/session.ts.
  const sessionPath = fs.existsSync(path.join(dir, "lib", "auth", "session.ts")) ? {} : { "@/lib/auth/session": ["./auth-session.d.ts"] };
  fs.writeFileSync(path.join(stubs, "auth-session.d.ts"), `export declare function getSession(): Promise<{ username: string } | null>;\n`);
  // lib/crud/field-writes.ts checks file references through lib/storage, which a check of the CRUD
  // code alone doesn't generate.
  const storagePath = fs.existsSync(path.join(dir, "lib", "storage", "index.ts")) ? {} : { "@/lib/storage": ["./lib-storage.d.ts"] };
  // lib/presets/store.ts also checks the store's access and names its file through lib/storage.
  fs.writeFileSync(
    path.join(stubs, "lib-storage.d.ts"),
    `export declare function getObjectStorage(): Storage.ObjectStorage;
export declare function isPrivateStorage(): boolean;
export declare function presetDocumentKey(): string | null;
export declare function isKnownStorageError(err: unknown): err is Error;
`,
  );
  const tsconfig = path.join(stubs, "tsconfig.json");
  fs.writeFileSync(
    tsconfig,
    JSON.stringify({
      compilerOptions: {
        target: PANEL_CHECK_TARGET,
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["ES2022", "DOM"],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        // lib/seeder/config.ts reads and writes its config file with fs and path.
        types: ["node"],
        typeRoots: [path.join(ROOT, "node_modules", "@types")],
        // Relative to this tsconfig, which sits one folder below the panel root.
        paths: {
          "@/lib/db": ["./db.d.ts"],
          "@/lib/prisma": ["./prisma.d.ts"],
          "@prisma/client": ["./prisma-client.d.ts"],
          "@/server/trpc/init": ["./trpc-init.d.ts"],
          "@/lib/auth": ["./lib-auth.d.ts"],
          ...sessionPath,
          ...storagePath,
          "@/*": ["../*"],
          "next/server": ["./next-server.d.ts"],
          "next/headers": ["./next-headers.d.ts"],
          "@trpc/server": ["./trpc-server.d.ts"],
          "@faker-js/faker": ["./faker.d.ts"],
          kysely: [path.join(ROOT, "node_modules", "kysely")],
          zod: [path.join(ROOT, "node_modules", "zod")],
          fflate: [path.join(ROOT, "node_modules", "fflate")],
          "@dagrejs/dagre": [path.join(ROOT, "node_modules", "@dagrejs", "dagre")],
        },
      },
      include: [
        "global.d.ts",
        "../lib/crud/**/*.ts",
        "../lib/export/**/*.ts",
        "../lib/import/**/*.ts",
        // Audit Logs: the contract, the write context and the viewer's queries, with their routes.
        "../lib/audit/**/*.ts",
        "../lib/graph/**/*.ts",
        "../app/api/graph/**/*.ts",
        "../server/trpc/routers/graph.ts",
        "../lib/parsed-schema.ts",
        "../app/api/crud/**/*.ts",
        "../app/api/audit/**/*.ts",
        "../server/trpc/routers/audit.ts",
        // Undo redemption, in both API layers.
        "../app/api/undo/**/*.ts",
        "../server/trpc/routers/undo.ts",
        // The export download and import routes, in both API layers; they pull in lib/export,
        // lib/import and lib/auth (the real login check, lib/auth/require-auth.ts).
        "../app/api/export/**/*.ts",
        "../app/api/import/**/*.ts",
        "../server/trpc/routers/crud/**/*.ts",
        // The seed endpoints build a Schema.SchemaData from lib/parsed-schema.ts; they pull in
        // lib/seeder and lib/model-store.
        "../app/api/seed/**/*.ts",
        "../server/trpc/routers/seed.ts",
        "../lib/seeder/dependency-order.ts",
        // Both APIs share the connection probe and nullable record-count contract.
        "../app/api/stats/route.ts",
        "../server/trpc/routers/stats.ts",
        // Trigger inspection, when the panel has it: the catalog state the panel reads and the
        // script the CLI runs through the panel's database client.
        "../lib/parsed-triggers.ts",
        "../scripts/acaraje-triggers.ts",
        // The Triggers pages' endpoints, in both API layers, and what they read through.
        "../lib/triggers/**/*.ts",
        "../app/api/triggers/**/*.ts",
        "../server/trpc/routers/triggers.ts",
        // The Schemas and Relations endpoints serve the schema metadata (lib/schema-metadata.ts),
        // and lib/parsed-routines.ts is the routine snapshot, when the panel has them.
        "../app/api/schemas/**/*.ts",
        "../app/api/relations/**/*.ts",
        "../server/trpc/routers/schemas.ts",
        "../server/trpc/routers/relations.ts",
        "../lib/parsed-routines.ts",
        // Functions & Procedures (lib/routines.ts is the only importer of lib/parsed-routines.ts).
        "../app/api/routines/**/*.ts",
        "../server/trpc/routers/routines.ts",
        // Database Views: lib/views (catalog.ts is the only importer of lib/parsed-views.ts) and its
        // endpoints in both API layers.
        "../lib/parsed-views.ts",
        "../lib/views/catalog.ts",
        "../lib/views/filters.ts",
        "../lib/views/read.ts",
        "../lib/views/database.ts",
        "../lib/views/exposure.ts",
        "../lib/views/manage.ts",
        "../lib/views/export-source.ts",
        "../lib/views/export.ts",
        // The local SQL manager, when the panel has it (generateViews).
        "../lib/views/proposal.ts",
        "../lib/views/proposal-store.ts",
        "../lib/views/verify.ts",
        "../scripts/acaraje-views.ts",
        "../acaraje.views.json",
        "../app/api/views/**/*.ts",
        "../server/trpc/routers/views.ts",
        "../server/trpc/routers/view-changes.ts",
        // The Models diagram's mapping from the Schemas and Relations responses and its layout, when
        // the panel has them.
        "../lib/schema-diagram.ts",
        "../lib/schema-diagram-layout.ts",
        // Saved Table Presets, when the panel has them: the contract, the source checks and the store,
        // with their endpoints in both API layers.
        "../lib/presets/**/*.ts",
        "../app/api/presets/**/*.ts",
        "../server/trpc/routers/presets.ts",
      ],
    }),
  );

  try {
    execFileSync(TSC, ["-p", tsconfig], { encoding: "utf-8", stdio: "pipe" });
    return "";
  } catch (error: any) {
    // No exit status means the compiler never ran (missing binary, a mocked child_process...):
    // that must fail the caller, never read as a clean result.
    if (typeof error?.status !== "number") throw error;
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
    return output || `tsc exited with code ${error.status} without printing a diagnostic`;
  } finally {
    fs.rmSync(stubs, { recursive: true, force: true });
  }
}

/**
 * Type-checks a Better Auth panel's lib/auth, scripts/acaraje-auth.ts, app/api/auth and proxy.ts in `dir`
 * against the real Better Auth and Kysely types (both devDependencies of the CLI repository), so
 * the generated configuration and every Better Auth API the script calls are checked by the
 * compiler. When the panel's CRUD code was generated too, the Data Import routes and lib/import
 * are checked with them, against this login check's session rather than the classic one. Only
 * the project's database clients (and the generated Prisma Client's namespace) are stubbed:
 * lib/prisma.ts needs a generated Prisma client, and the Kysely client needs a driver. Same result
 * contract as typeCheckPanel.
 */
// A transaction client's delegates (tx.product.deleteMany(...)) and raw queries all return
// promises, as Prisma's do, so a transaction's result keeps a type.
const TRANSACTION_CLIENT = "Record<string, Record<string, (...args: any[]) => Promise<any>>> & { $queryRawUnsafe(...args: any[]): Promise<any>; $executeRawUnsafe(...args: any[]): Promise<any> }";

// What lib/audit/context.ts uses of the generated Prisma Client: an interactive transaction.
const PRISMA_CLIENT_TYPES = `export declare type PrismaClient = Record<string, any> & {
  $transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, options?: unknown): Promise<T>;
};
`;

export function typeCheckBetterAuth(dir: string): string {
  const stubs = path.join(dir, STUBS_DIR);
  fs.mkdirSync(stubs, { recursive: true });
  fs.writeFileSync(path.join(stubs, "db.d.ts"), `export declare const db: import("kysely").Kysely<any>;\n`);
  fs.writeFileSync(path.join(stubs, "prisma.d.ts"), `export declare const prisma: any;\n`);
  // The generated Prisma Client's namespace, for the sentinels Data Import writes (Prisma.DbNull).
  fs.writeFileSync(
    path.join(stubs, "prisma-client.d.ts"),
    `${PRISMA_CLIENT_TYPES}export declare namespace Prisma {\n  type TransactionClient = ${TRANSACTION_CLIENT};\n  const DbNull: unknown;\n  const JsonNull: unknown;\n}\n`,
  );
  // lib/parsed-schema.ts is typed with the panel's global PrismaSchema types.
  fs.writeFileSync(path.join(stubs, "global.d.ts"), writeGlobalTypes().toString());
  // The parts of Next.js the generated auth routes and proxy use (Next isn't installed here).
  fs.writeFileSync(
    path.join(stubs, "next-server.d.ts"),
    `export declare class NextRequest extends Request {
  nextUrl: URL;
}
export declare class NextResponse extends Response {
  static json(body: unknown, init?: ResponseInit): NextResponse;
  static redirect(url: string | URL, status?: number): NextResponse;
  static next(): NextResponse;
}
`,
  );
  fs.writeFileSync(path.join(stubs, "next-headers.d.ts"), `export declare function headers(): Promise<Headers>;\n`);
  // The file route checks the session through lib/auth, which isn't part of the storage code.
  fs.writeFileSync(
    path.join(stubs, "lib-auth.d.ts"),
    `export declare function requireAuthResponse(): Promise<{ session: unknown; error?: undefined } | { session?: undefined; error: Response }>;\n`,
  );
  // Data Import validation checks mapped file references through lib/crud/field-writes.ts, which
  // reads lib/storage; a Better Auth panel generated without storage code has none.
  const storagePath = fs.existsSync(path.join(dir, "lib", "storage", "index.ts")) ? {} : { "@/lib/storage": ["./lib-storage.d.ts"] };
  fs.writeFileSync(path.join(stubs, "lib-storage.d.ts"), `export declare function getObjectStorage(): Storage.ObjectStorage;\n`);
  const tsconfig = path.join(stubs, "tsconfig.json");
  fs.writeFileSync(
    tsconfig,
    JSON.stringify({
      compilerOptions: {
        target: PANEL_CHECK_TARGET,
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["ES2022", "DOM"],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: ["node"],
        typeRoots: [path.join(ROOT, "node_modules", "@types")],
        paths: {
          "@/lib/db": ["./db.d.ts"],
          "@/lib/prisma": ["./prisma.d.ts"],
          "@prisma/client": ["./prisma-client.d.ts"],
          ...storagePath,
          "@/*": ["../*"],
          "next/server": ["./next-server.d.ts"],
          "next/headers": ["./next-headers.d.ts"],
        },
      },
      // proxy.ts and app/api/auth exist once the whole panel is generated, and app/api/import with
      // lib/import once its CRUD code is.
      include: [
        "global.d.ts",
        "../lib/auth/**/*.ts",
        "../scripts/**/*.ts",
        "../app/api/auth/**/*.ts",
        "../proxy.ts",
        "../lib/import/**/*.ts",
        "../app/api/import/**/*.ts",
      ],
    }),
  );
  // Package imports (better-auth and its subpaths, kysely) resolve through the repository's own
  // node_modules, with their package.json exports intact.
  const nodeModules = path.join(dir, "node_modules");
  const linked = !fs.existsSync(nodeModules);
  if (linked) fs.symlinkSync(path.join(ROOT, "node_modules"), nodeModules, "dir");

  try {
    execFileSync(TSC, ["-p", tsconfig], { encoding: "utf-8", stdio: "pipe" });
    return "";
  } catch (error: any) {
    if (typeof error?.status !== "number") throw error;
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
    return output || `tsc exited with code ${error.status} without printing a diagnostic`;
  } finally {
    fs.rmSync(stubs, { recursive: true, force: true });
    if (linked) fs.unlinkSync(nodeModules);
  }
}

/**
 * Type-checks a panel's storage code in `dir`: lib/storage, the drive routes and the tRPC drive
 * router, against the real MinIO, Google Cloud Storage, Vercel Blob and zod types
 * (devDependencies of the CLI repository). Next.js and tRPC aren't installed here, so they are
 * stubbed by the shape these files use. Same result contract as typeCheckPanel.
 */
export function typeCheckStorage(dir: string): string {
  const stubs = path.join(dir, STUBS_DIR);
  fs.mkdirSync(stubs, { recursive: true });
  fs.writeFileSync(path.join(stubs, "global.d.ts"), writeGlobalTypes().toString());
  fs.writeFileSync(
    path.join(stubs, "next-server.d.ts"),
    `export declare class NextRequest extends Request {
  nextUrl: URL;
}
export declare class NextResponse extends Response {
  static json(body: unknown, init?: ResponseInit): NextResponse;
}
`,
  );
  fs.writeFileSync(
    path.join(stubs, "next-headers.d.ts"),
    `export declare function cookies(): Promise<{ get(name: string): { name: string; value: string } | undefined }>;\n`,
  );
  fs.writeFileSync(
    path.join(stubs, "trpc-server.d.ts"),
    `export declare class TRPCError extends Error {
  constructor(opts: { code: string; message?: string; cause?: unknown });
  code: string;
}
`,
  );
  fs.writeFileSync(
    path.join(stubs, "trpc-init.d.ts"),
    `type Resolver<I, R> = (opts: { input: I; ctx: unknown }) => R;
type Procedure = {
  input<S extends import("zod").ZodType>(schema: S): {
    query<R>(resolver: Resolver<import("zod").infer<S>, R>): unknown;
    mutation<R>(resolver: Resolver<import("zod").infer<S>, R>): unknown;
  };
  query<R>(resolver: Resolver<undefined, R>): unknown;
  mutation<R>(resolver: Resolver<undefined, R>): unknown;
};
export declare const router: (procedures: Record<string, unknown>) => unknown;
export declare const protectedProcedure: Procedure;
export declare function internalError(err: unknown, fallback: string): never;
`,
  );
  // The file route checks the session through lib/auth, which isn't part of the storage code.
  fs.writeFileSync(
    path.join(stubs, "lib-auth.d.ts"),
    `export declare function requireAuthResponse(): Promise<{ session: unknown; error?: undefined } | { session?: undefined; error: Response }>;\n`,
  );
  // An upload made from a record form's picker reads that field's limits from lib/crud, which the
  // CRUD step generates; the real module (no field mapped) stands in for it.
  fs.writeFileSync(path.join(stubs, "lib-crud-field-mappings.ts"), writeFieldMappings([]).toString());
  const tsconfig = path.join(stubs, "tsconfig.json");
  fs.writeFileSync(
    tsconfig,
    JSON.stringify({
      compilerOptions: {
        target: PANEL_CHECK_TARGET,
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["ES2022", "DOM", "DOM.Iterable"],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: ["node"],
        typeRoots: [path.join(ROOT, "node_modules", "@types")],
        paths: {
          "@/server/trpc/init": ["./trpc-init.d.ts"],
          "@/lib/auth": ["./lib-auth.d.ts"],
          "@/lib/crud/field-mappings": ["./lib-crud-field-mappings.ts"],
          "@/*": ["../*"],
          "next/server": ["./next-server.d.ts"],
          "next/headers": ["./next-headers.d.ts"],
          "@trpc/server": ["./trpc-server.d.ts"],
        },
      },
      include: ["global.d.ts", "../lib/storage/**/*.ts", "../app/api/drive/**/*.ts", "../server/trpc/routers/drive.ts"],
    }),
  );
  // @vercel/blob and zod resolve through the repository's own node_modules, exports intact.
  const nodeModules = path.join(dir, "node_modules");
  const linked = !fs.existsSync(nodeModules);
  if (linked) fs.symlinkSync(path.join(ROOT, "node_modules"), nodeModules, "dir");

  try {
    execFileSync(TSC, ["-p", tsconfig], { encoding: "utf-8", stdio: "pipe" });
    return "";
  } catch (error: any) {
    if (typeof error?.status !== "number") throw error;
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
    return output || `tsc exited with code ${error.status} without printing a diagnostic`;
  } finally {
    fs.rmSync(stubs, { recursive: true, force: true });
    if (linked) fs.unlinkSync(nodeModules);
  }
}
