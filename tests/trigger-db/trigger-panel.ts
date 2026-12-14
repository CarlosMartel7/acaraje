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
import { linkModules, panelDependencies, prismaCli, prismaInstall, writePanelTsconfig } from "../helpers/panel-install";

// A generated panel as a developer runs it, for the Trigger Manager checks in tests/trigger-db: its
// own node_modules (the CLI's dependencies, plus the Prisma CLI and client and better-sqlite3 that
// generated panels install), its .env, and its database provisioned with Product and the README
// AuditLogs template. Nothing in the flow is a stand-in: the CLI runs the panel's
// scripts/acaraje-triggers.ts with the panel's tsx and, for Prisma panels, the panel's Prisma CLI;
// the panel's proposal endpoint (REST route or tRPC procedure) runs over the panel's own client.

export type Orm = "prisma" | "pure-sql";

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

/** The panel dependencies with the client generated for `dialect`'s schema (REST and tRPC panels share it). */
const prismaFor = (dialect: Dialect) => prismaInstall(`trigger-${dialect}`, prismaSchema(dialect));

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
  writePanelTsconfig(dir);
  linkModules(dir, orm === "prisma" ? prismaFor(dialect) : panelDependencies());
  if (orm === "prisma") fs.mkdirSync(path.join(dir, "prisma", "migrations"), { recursive: true });

  const database = dialect === "sqlite" ? openSqlite(path.join(tempDir("trigger-panel-sqlite"), "panel.db")) : await freshDatabase(dialect, 2);
  fs.writeFileSync(path.join(dir, ".env"), `DATABASE_URL="${database.url}"\n`);
  if (orm === "prisma") {
    execFileSync(prismaCli(prismaFor(dialect)), ["db", "push", "--skip-generate", "--schema", path.join("prisma", "schema.prisma")], { cwd: dir, stdio: "pipe" });
  } else {
    await database.exec(PRODUCT_SQL[dialect]);
    await database.exec(auditLogSql(dialect));
  }

  // The panel's own client, for the endpoint's AuditLogs check.
  let prisma: any;
  let client: Record<string, unknown>;
  if (orm === "prisma") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaClient } = require(path.join(prismaFor(dialect), "node_modules", "@prisma", "client"));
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
