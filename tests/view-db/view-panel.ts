import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

import { ApiLayer } from "../../src/shared/api-layer";
import { generateRestOfApi } from "../../src/steps/generate-rest-of-api";
import { generateSchemaMetadata } from "../../src/steps/generate-metadata";
import { generateViews } from "../../src/steps/generate-views";
import { readGeneratedSchema } from "../../src/update/generated-state";
import { loadUpdateConfig } from "../../src/update/config";
import { readMetadataSet } from "../../src/metadata/metadata-files";
import { Prompts } from "../../src/commands/triggers";
import { ViewsOutcome, runViews, runViewsSync } from "../../src/commands/views";
import { generatedProject } from "../helpers/generated-project";
import { TRPCErrorStub, loadGeneratedModule, trpcRouterStub } from "../helpers/generated-module";
import { linkModules, panelDependencies, prismaCli, prismaInstall, writePanelTsconfig } from "../helpers/panel-install";
import { Dialect, TestDatabase, freshDatabase, openSqlite, tempDir } from "../audit-db/databases";

// A generated panel as a developer runs it, for the Database View Support checks in tests/view-db:
// its own node_modules (the CLI's dependencies, plus the Prisma CLI and client and better-sqlite3
// that generated panels install), its .env, and its database holding Customer and the views of the
// test. The CLI runs the panel's scripts/acaraje-catalog.ts and scripts/acaraje-views.ts with tsx
// and, for Prisma panels, the panel's Prisma CLI; the endpoints (REST routes or tRPC procedures) run
// over the panel's own client.

export type Orm = "prisma" | "pure-sql";

// One column per line, the layout the SQL schema parser reads.
const CUSTOMER_SQL: Record<Dialect, string> = {
  postgresql: `CREATE TABLE "Customer" (\n  "id" SERIAL PRIMARY KEY,\n  "email" TEXT NOT NULL,\n  "tier" TEXT NOT NULL,\n  "credit" INTEGER NOT NULL\n);`,
  mysql: "CREATE TABLE `Customer` (\n  `id` INT AUTO_INCREMENT PRIMARY KEY,\n  `email` VARCHAR(255) NOT NULL,\n  `tier` VARCHAR(255) NOT NULL,\n  `credit` INT NOT NULL\n) ENGINE=InnoDB;",
  sqlite: `CREATE TABLE "Customer" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "email" TEXT NOT NULL,\n  "tier" TEXT NOT NULL,\n  "credit" INTEGER NOT NULL\n);`,
};

const prismaSchema = (dialect: Dialect) => `datasource db {
  provider = "${dialect}"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model Customer {
  id     Int    @id @default(autoincrement())
  email  String
  tier   String
  credit Int
}
`;

const prismaFor = (dialect: Dialect) => prismaInstall(`view-${dialect}`, prismaSchema(dialect));

/** An identifier quoted for `dialect`. */
export const q = (dialect: Dialect, name: string) => (dialect === "mysql" ? `\`${name}\`` : `"${name}"`);

const CUSTOMERS: [string, string, number][] = [
  ["ana@example.com", "gold", 10],
  ["bo@example.com", "basic", 0],
  ["cy@example.com", "gold", 25],
  ["di@example.com", "basic", 5],
  ["ed@example.com", "silver", 0],
];

export interface ViewPanel {
  dir: string;
  dialect: Dialect;
  orm: Orm;
  api: ApiLayer;
  database: TestDatabase;
  /** The id lib/parsed-views.ts records for the view named `name`, or null. */
  idOf: (name: string) => string | null;
  /** The views lib/parsed-views.ts records. */
  parsed: () => SchemaMetadata.ViewSnapshot;
  /** The Database Views list, as the panel's API answers it (a local panel). */
  list: () => Promise<Views.ListData>;
  /** A page of a view's rows through the panel's API layer, as a local or deployed panel. */
  rows: (id: string, request?: Views.RowsRequest, env?: "development" | "production") => Promise<{ ok: true; data: Views.RowsData } | { ok: false; status: number; error: string; failure?: Views.Failure }>;
  /** POST /api/views/export (a download route in both API layers). */
  exportRows: (id: string, body: Record<string, unknown>) => Promise<{ status: number; text: string; body: any }>;
  /** Removes or restores a view's page through the panel's API layer (a local panel). */
  setExposed: (id: string, exposed: boolean) => Promise<void>;
  /** Saves a change for the CLI through the panel's proposal endpoint; returns the proposal id. */
  propose: (input: Views.ProposalInput) => Promise<string>;
  /** Reviews a change through the endpoint without saving it: the refusal reasons, or [] when accepted. */
  refusals: (input: Views.ProposalInput) => Promise<string[]>;
  /** `acaraje views prepare` / `apply`, answering the confirmation with `answer`. */
  cli: (action: "prepare" | "apply", id: string, options?: { prepareOnly?: boolean; answer?: boolean }) => Promise<ViewsOutcome & { log: string[]; asked: string[] }>;
  /** `acaraje views sync`. */
  sync: () => ViewsOutcome & { log: string[] };
  /** The names of the views installed in the database, read directly. */
  installed: () => Promise<string[]>;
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

const INSTALLED: Record<Dialect, string> = {
  postgresql: "SELECT table_name AS name FROM information_schema.views WHERE table_schema = current_schema() ORDER BY table_name",
  mysql: "SELECT TABLE_NAME AS name FROM information_schema.VIEWS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME",
  sqlite: "SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name",
};

/**
 * A generated `orm` + `api` panel over a fresh `dialect` database holding Customer, its rows and
 * the views in `views` (statements of the developer's own), synchronized once, as after
 * `acaraje init`.
 */
export async function openViewPanel(dialect: Dialect, orm: Orm, api: ApiLayer, views: string[]): Promise<ViewPanel> {
  const dir = generatedProject({ orm, api, schema: orm === "prisma" ? prismaSchema(dialect) : CUSTOMER_SQL[dialect], provider: dialect });
  generateRestOfApi(api, dir);
  const generated = readGeneratedSchema(dir);
  if (!generated.ok) throw new Error(generated.message);
  generateSchemaMetadata(generated.schema, orm, dir);
  generateViews("Acaraje", api, orm, dir);
  writePanelTsconfig(dir);
  linkModules(dir, orm === "prisma" ? prismaFor(dialect) : panelDependencies());
  if (orm === "prisma") fs.mkdirSync(path.join(dir, "prisma", "migrations"), { recursive: true });

  const database = dialect === "sqlite" ? openSqlite(path.join(tempDir("view-panel-sqlite"), "panel.db")) : await freshDatabase(dialect, 2);
  fs.writeFileSync(path.join(dir, ".env"), `DATABASE_URL="${database.url}"\n`);
  if (orm === "prisma") {
    execFileSync(prismaCli(prismaFor(dialect)), ["db", "push", "--skip-generate", "--schema", path.join("prisma", "schema.prisma")], { cwd: dir, stdio: "pipe" });
  } else {
    await database.exec(CUSTOMER_SQL[dialect]);
  }
  for (const [email, tier, credit] of CUSTOMERS) {
    await database.query(`INSERT INTO ${q(dialect, "Customer")} (${q(dialect, "email")}, ${q(dialect, "tier")}, ${q(dialect, "credit")}) VALUES (?, ?, ?)`, [email, tier, credit]);
  }
  for (const statement of views) await database.exec(statement);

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

  // Each call runs as a server started in the panel's folder (next dev or next start), with the
  // panel's DATABASE_URL. Modules are loaded fresh, so lib/parsed-views.ts is read as it is now.
  const inPanel = async <T>(env: "development" | "production", call: () => Promise<T>): Promise<T> => {
    const previous = { cwd: process.cwd(), NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL };
    process.chdir(dir);
    Object.assign(process.env, { NODE_ENV: env, DATABASE_URL: database.url });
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
  const stubs = () => ({
    "next/server": nextServer,
    "@/lib/auth/require-auth": authorized,
    "@/server/trpc/init": trpcRouterStub(),
    "@trpc/server": { TRPCError: TRPCErrorStub },
    ...client,
  });
  const load = (file: string) => loadGeneratedModule(dir, file, stubs());

  const endpoint = (request: { input: Views.ProposalInput; save: boolean }): Promise<{ ok: true; review: Views.ProposalReview } | { ok: false; errors: string[] }> =>
    inPanel("development", async () => {
      if (api === "rest") {
        const answer = await load("app/api/views/proposal/route.ts").POST({ json: async () => request });
        return answer.status === 200 ? { ok: true, review: answer.body } : { ok: false, errors: answer.body.errors ?? [answer.body.error] };
      }
      try {
        return { ok: true, review: await load("server/trpc/routers/view-changes.ts").viewChangesRouter.propose.call(request) };
      } catch (error) {
        return { ok: false, errors: [(error as Error).message] };
      }
    });

  const config = loadUpdateConfig(dir);
  if (!config.ok) throw new Error(config.message);
  const parsed = () => {
    const views = readMetadataSet(dir).views;
    if (!views) throw new Error("lib/parsed-views.ts can't be read");
    return views;
  };

  const panel: ViewPanel = {
    dir,
    dialect,
    orm,
    api,
    database,
    parsed,
    idOf: (name) => {
      const state = parsed();
      return (state.status === "verified" && state.views?.find((view) => view.name === name)?.id) || null;
    },
    list: () =>
      inPanel("development", async () =>
        api === "rest" ? (await load("app/api/views/route.ts").GET()).body : load("server/trpc/routers/views.ts").viewsRouter.list.call(),
      ),
    rows: (id, request = {}, env = "development") =>
      inPanel(env, async () => {
        if (api === "rest") {
          const params = new URLSearchParams({ view: id });
          for (const [key, value] of Object.entries(request)) {
            if (value !== undefined) params.set(key, typeof value === "string" ? value : JSON.stringify(value));
          }
          const answer = await load("app/api/views/rows/route.ts").GET({ url: `http://panel/api/views/rows?${params}` });
          return answer.status === 200 ? { ok: true, data: answer.body } : { ok: false, status: answer.status, error: answer.body.error, failure: answer.body.failure };
        }
        try {
          return { ok: true, data: await load("server/trpc/routers/views.ts").viewsRouter.rows.call({ id, ...request }) };
        } catch (error) {
          return { ok: false, status: 0, error: (error as Error).message };
        }
      }),
    exportRows: (id, body) =>
      inPanel("production", async () => {
        const answer = await load("app/api/views/export/route.ts").POST({ url: `http://panel/api/views/export?view=${encodeURIComponent(id)}`, json: async () => body });
        if (answer instanceof Response) return { status: answer.status, text: Buffer.from(await answer.arrayBuffer()).toString("utf-8"), body: null };
        return { status: answer.status, text: "", body: answer.body };
      }),
    setExposed: (id, exposed) =>
      inPanel("development", async () => {
        if (api === "rest") {
          const answer = await load("app/api/views/exposure/route.ts").POST({ json: async () => ({ id, exposed }) });
          if (answer.status !== 200) throw new Error(answer.body.error);
        } else {
          await load("server/trpc/routers/views.ts").viewsRouter.setExposure.call({ id, exposed });
        }
      }),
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
      const outcome = await runViews(action, id, { prepareOnly }, { config: config.config, prompts: ui.value, runners: { baseDir: dir } });
      return { ...outcome, log: ui.log, asked: ui.asked };
    },
    sync: () => {
      const ui = prompts(false);
      return { ...runViewsSync(dialect, { prompts: ui.value, runners: { baseDir: dir } }), log: ui.log };
    },
    installed: async () => (await database.query(INSTALLED[dialect])).map((row) => String(row.name)),
    close: async () => {
      await prisma?.$disconnect();
      await database.close();
    },
  };

  const synchronized = panel.sync();
  if (!synchronized.ok) throw new Error(`The first synchronization failed: ${synchronized.message}`);
  return panel;
}
