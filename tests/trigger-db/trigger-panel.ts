import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

import { auditLogPrismaModel, auditLogSql } from "../../src/shared/audit-log";
import { ApiLayer } from "../../src/shared/api-layer";
import { generateRestOfApi } from "../../src/steps/generate-rest-of-api";
import { generateSchemaMetadata } from "../../src/steps/generate-metadata";
import { generateTriggers } from "../../src/steps/generate-triggers";
import { readGeneratedSchema } from "../../src/update/generated-state";
import { loadUpdateConfig } from "../../src/update/config";
import { CATALOG_QUERIES, normalizeCatalog } from "../../src/triggers/catalog";
import { readParsedTriggers } from "../../src/triggers/parsed-triggers";
import { Prompts, TriggersOutcome, runSync, runTriggers } from "../../src/commands/triggers";
import { generatedProject } from "../helpers/generated-project";
import { TRPCErrorStub, loadGeneratedModule, trpcInitStub } from "../helpers/generated-module";
import { Dialect, TestDatabase, freshDatabase, openSqlite, tempDir } from "../audit-db/databases";

// A generated panel as a developer runs it, for the Trigger Manager checks in tests/trigger-db: its
// own node_modules (the CLI's dependencies, plus the Prisma CLI and client and better-sqlite3 that
// generated panels install), its .env, and its database provisioned with Product and the README
// AuditLogs template. Nothing in the flow is a stand-in: the CLI runs the panel's
// scripts/acaraje-triggers.ts with the panel's tsx and, for Prisma panels, the panel's Prisma CLI;
// the panel's proposal endpoint (REST route or tRPC procedure) runs over the panel's own client.

export type Orm = "prisma" | "pure-sql";

// The versions generated panels depend on (templates/config/package.json.ts).
const PRISMA_VERSION = "5.22.0";
const BETTER_SQLITE3_VERSION = "12.6.0";

const REPO_MODULES = path.resolve(__dirname, "..", "..", "node_modules");

// One column per line, the layout the SQL schema parser reads.
const PRODUCT_SQL: Record<Dialect, string> = {
  postgresql: `CREATE TABLE "Product" (\n  "id" SERIAL PRIMARY KEY,\n  "name" TEXT NOT NULL,\n  "status" TEXT,\n  "extra" TEXT\n);`,
  mysql: "CREATE TABLE `Product` (\n  `id` INT AUTO_INCREMENT PRIMARY KEY,\n  `name` VARCHAR(255) NOT NULL,\n  `status` VARCHAR(255),\n  `extra` VARCHAR(255)\n) ENGINE=InnoDB;",
  sqlite: `CREATE TABLE "Product" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "name" TEXT NOT NULL,\n  "status" TEXT,\n  "extra" TEXT\n);`,
};

const prismaSchema = (dialect: Dialect) => `datasource db {
  provider = "${dialect}"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model Product {
  id     Int     @id @default(autoincrement())
  name   String
  status String?
  extra  String?
}

${auditLogPrismaModel(dialect)}
`;

let dependencies: string | undefined;
const prismaInstalls = new Map<Dialect, string>();

/** The packages generated panels install that the CLI doesn't have (network), once per test file. */
function panelDependencies(): string {
  if (dependencies) return dependencies;
  const dir = tempDir("trigger-panel-deps");
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "trigger-panel-deps", private: true }));
  execFileSync("npm", ["install", "--no-audit", "--no-fund", `prisma@${PRISMA_VERSION}`, `@prisma/client@${PRISMA_VERSION}`, `better-sqlite3@${BETTER_SQLITE3_VERSION}`], {
    cwd: dir,
    stdio: "pipe",
  });
  dependencies = dir;
  return dir;
}

/**
 * The dependencies with a Prisma client generated for `dialect`'s schema. One copy per dialect:
 * @prisma/client loads the client generated next to it, so panels on different databases can't
 * share one, while the REST and tRPC panels of a dialect share the same schema.
 */
function prismaInstall(dialect: Dialect): string {
  const existing = prismaInstalls.get(dialect);
  if (existing) return existing;
  const dir = tempDir(`trigger-panel-prisma-${dialect}`);
  fs.cpSync(path.join(panelDependencies(), "node_modules"), path.join(dir, "node_modules"), { recursive: true, verbatimSymlinks: true });
  const schema = path.join(dir, "schema.prisma");
  fs.writeFileSync(schema, prismaSchema(dialect));
  execFileSync(path.join(dir, "node_modules", ".bin", "prisma"), ["generate", "--schema", schema], { cwd: dir, stdio: "pipe" });
  prismaInstalls.set(dialect, dir);
  return dir;
}

/** node_modules for the panel: the extra packages first, then every CLI dependency they don't shadow. */
function linkModules(dir: string, extra: string): void {
  const target = path.join(dir, "node_modules");
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target);
  for (const source of [path.join(extra, "node_modules"), REPO_MODULES]) {
    for (const entry of fs.readdirSync(source)) {
      if (entry === ".bin" || fs.existsSync(path.join(target, entry))) continue;
      fs.symlinkSync(path.join(source, entry), path.join(target, entry));
    }
  }
}

export interface TriggerPanel {
  dir: string;
  dialect: Dialect;
  orm: Orm;
  api: ApiLayer;
  database: TestDatabase;
  /** Saves a change for the CLI through the panel's proposal endpoint; returns the proposal id. */
  propose: (input: Triggers.ProposalInput) => Promise<string>;
  /** Reviews a change through the endpoint without saving it: the refusal reasons, or [] when accepted. */
  refusals: (input: Triggers.ProposalInput) => Promise<string[]>;
  /** `acaraje triggers prepare` / `apply`, answering the confirmation with `answer`. */
  cli: (action: "prepare" | "apply", id: string, options?: { prepareOnly?: boolean; answer?: boolean }) => Promise<TriggersOutcome & { log: string[]; asked: string[] }>;
  /** `acaraje triggers sync`. */
  sync: () => TriggersOutcome & { log: string[] };
  /** The trigger catalog read directly, with the query scripts/acaraje-triggers.ts runs. */
  catalog: () => Promise<Triggers.Catalog>;
  /** The state lib/parsed-triggers.ts records. */
  parsed: () => Extract<Triggers.ParsedTriggers, { status: "verified" }>;
  /** The Audit Triggers page's view of Product's installed capture. */
  productCapture: () => Triggers.AuditInstalled;
  /** The panel's generated lib/audit/triggers.ts. */
  auditSql: () => any;
  close: () => Promise<void>;
}

const authorized = { requireAuthResponse: async () => ({ session: { username: "admin", exp: 0 } }) };
const nextServer = { NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ status: init?.status ?? 200, body }) } };

function prompts(answer: boolean) {
  const log: string[] = [];
  const asked: string[] = [];
  const value: Prompts = {
    ask: async (message) => {
      asked.push(message);
      return answer;
    },
    note: (message, title) => log.push(`${title}\n${message}`),
    info: (message) => log.push(message),
    warn: (message) => log.push(`WARN ${message}`),
    success: (message) => log.push(message),
  };
  return { value, log, asked };
}

/** A generated `orm` + `api` panel over a fresh `dialect` database, with no trigger installed yet. */
export async function openTriggerPanel(dialect: Dialect, orm: Orm, api: ApiLayer): Promise<TriggerPanel> {
  const dir = generatedProject({ orm, api, schema: orm === "prisma" ? prismaSchema(dialect) : PRODUCT_SQL[dialect], provider: dialect });
  generateRestOfApi(api, dir);
  const generated = readGeneratedSchema(dir);
  if (!generated.ok) throw new Error(generated.message);
  generateSchemaMetadata(generated.schema, orm, dir);
  generateTriggers("Acaraje", dialect, orm, dir);
  fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./*"] }, module: "esnext", moduleResolution: "bundler", target: "es2022", strict: true } }));
  linkModules(dir, orm === "prisma" ? prismaInstall(dialect) : panelDependencies());
  if (orm === "prisma") fs.mkdirSync(path.join(dir, "prisma", "migrations"), { recursive: true });

  const database = dialect === "sqlite" ? openSqlite(path.join(tempDir("trigger-panel-sqlite"), "panel.db")) : await freshDatabase(dialect, 2);
  fs.writeFileSync(path.join(dir, ".env"), `DATABASE_URL="${database.url}"\n`);
  if (orm === "prisma") {
    execFileSync(path.join(prismaInstall(dialect), "node_modules", ".bin", "prisma"), ["db", "push", "--skip-generate", "--schema", path.join("prisma", "schema.prisma")], { cwd: dir, stdio: "pipe" });
  } else {
    await database.exec(PRODUCT_SQL[dialect]);
    await database.exec(auditLogSql(dialect));
  }

  // The panel's own client, for the endpoint's AuditLogs check.
  let prisma: any;
  let client: Record<string, unknown>;
  if (orm === "prisma") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaClient } = require(path.join(prismaInstall(dialect), "node_modules", "@prisma", "client"));
    prisma = new PrismaClient({ datasources: { db: { url: database.url } } });
    client = { "@/lib/prisma": { prisma } };
  } else {
    client = { "@/lib/db": { db: database.db } };
  }

  // The endpoint runs in local development, in the panel's folder, with the panel's DATABASE_URL.
  const inPanel = async <T>(call: () => Promise<T>): Promise<T> => {
    const previous = { cwd: process.cwd(), NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };
    process.chdir(dir);
    Object.assign(process.env, { NODE_ENV: "development", DATABASE_URL: database.url });
    try {
      return await call();
    } finally {
      process.chdir(previous.cwd);
      for (const key of ["NODE_ENV", "DATABASE_URL"] as const) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  };
  const endpoint = (request: { input: Triggers.ProposalInput; save: boolean }): Promise<{ ok: true; review: Triggers.ProposalReview } | { ok: false; errors: string[] }> =>
    inPanel(async () => {
      if (api === "rest") {
        const route = loadGeneratedModule(dir, "app/api/triggers/proposal/route.ts", { "next/server": nextServer, "@/lib/auth/require-auth": authorized, ...client });
        const answer = await route.POST({ json: async () => request });
        return answer.status === 200 ? { ok: true, review: answer.body } : { ok: false, errors: answer.body.errors ?? [answer.body.error] };
      }
      const { triggersRouter } = loadGeneratedModule(dir, "server/trpc/routers/triggers.ts", {
        "@/server/trpc/init": {
          ...trpcInitStub,
          router: (procedures: unknown) => procedures,
          protectedProcedure: {
            input: (schema: any) => ({ query: (handler: unknown) => ({ schema, handler }), mutation: (handler: unknown) => ({ schema, handler }) }),
            query: (handler: unknown) => ({ handler }),
          },
        },
        "@trpc/server": { TRPCError: TRPCErrorStub },
        ...client,
      });
      try {
        return { ok: true, review: await triggersRouter.propose.handler({ input: triggersRouter.propose.schema.parse(request) }) };
      } catch (error) {
        return { ok: false, errors: [(error as Error).message] };
      }
    });

  const config = loadUpdateConfig(dir);
  if (!config.ok) throw new Error(config.message);
  const parsed = () => {
    const state = readParsedTriggers(dir);
    if (state?.status !== "verified") throw new Error(`lib/parsed-triggers.ts isn't verified: ${JSON.stringify(state)}`);
    return state;
  };

  return {
    dir,
    dialect,
    orm,
    api,
    database,
    propose: async (input) => {
      const outcome = await endpoint({ input, save: true });
      if (!outcome.ok) throw new Error(`The panel refused the change: ${outcome.errors.join(" ")}`);
      return outcome.review.proposal.id;
    },
    refusals: async (input) => {
      const outcome = await endpoint({ input, save: false });
      return outcome.ok ? [] : outcome.errors;
    },
    cli: async (action, id, { prepareOnly = false, answer = true } = {}) => {
      const ui = prompts(answer);
      const outcome = await runTriggers(action, id, { prepareOnly }, { config: config.config, prompts: ui.value, runners: { baseDir: dir } });
      return { ...outcome, log: ui.log, asked: ui.asked };
    },
    sync: () => {
      const ui = prompts(false);
      return { ...runSync(dialect, { prompts: ui.value, runners: { baseDir: dir } }), log: ui.log };
    },
    catalog: async () => normalizeCatalog(dialect, await database.query(CATALOG_QUERIES[dialect])),
    parsed,
    productCapture: () => {
      const audit = loadGeneratedModule(dir, "lib/triggers/audit.ts");
      return audit.auditTableOptions(parsed()).find((option: Triggers.AuditTableOption) => option.table === "Product").installed;
    },
    auditSql: () => loadGeneratedModule(dir, "lib/audit/triggers.ts"),
    close: async () => {
      await prisma?.$disconnect();
      await database.close();
    },
  };
}
