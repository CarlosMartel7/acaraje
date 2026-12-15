import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { sql } from "kysely";

import { auditLogPrismaModel, auditLogSql } from "../../src/shared/audit-log";
import { AuditCapture, auditTableFromModel, auditTriggerSql } from "../helpers/audit-triggers";
import { prismaParser } from "../../src/steps/prisma-parser";
import { sqlParser } from "../../src/steps/sql-parser";
import { ApiLayer } from "../../src/shared/api-layer";
import { generatedProject, schemaFile } from "../helpers/generated-project";
import { auditPanel } from "../helpers/audit-panel";
import { CATALOG_QUERIES, normalizeCatalog } from "../../src/triggers/catalog";
import { writeParsedTriggersFile } from "../../src/triggers/parsed-triggers";
import { Dialect, TestDatabase, freshDatabase, openSqlite, tempDir } from "./databases";

// A generated panel over a real database, for the Audit Logs end-to-end tests in tests/audit-db:
// the database provisioned the way a project would (its schema plus the README AuditLogs
// template), capture triggers on its one table, Product, and the panel's own handlers
// (tests/helpers/audit-panel.ts) over the project's client, Prisma or Kysely.

export type Orm = "prisma" | "pure-sql";

// The Prisma version generated panels depend on (templates/config/package.json.ts).
const PRISMA_VERSION = "5.22.0";

const SQL_DIALECT = { postgresql: "PostgreSql", mysql: "Mysql", sqlite: "Sqlite" } as const;

// One column per line, the layout the SQL schema parser reads.
const PRODUCT_SQL: Record<Dialect, string> = {
  postgresql: `CREATE TABLE "Product" (\n  "id" SERIAL PRIMARY KEY,\n  "name" TEXT NOT NULL,\n  "status" TEXT\n);`,
  mysql: "CREATE TABLE `Product` (\n  `id` INT AUTO_INCREMENT PRIMARY KEY,\n  `name` VARCHAR(255) NOT NULL,\n  `status` VARCHAR(32)\n) ENGINE=InnoDB;",
  sqlite: `CREATE TABLE "Product" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "name" TEXT NOT NULL,\n  "status" TEXT\n);`,
};

const prismaSchema = (dialect: Dialect, clientDir: string, reversalFixtures: boolean) => `datasource db {
  provider = "${dialect}"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
  output   = "${clientDir}"
}

model Product {
  id     Int     @id @default(autoincrement())
  name   String
  status String?${reversalFixtures ? "\n  apiToken String?\n  createdAt DateTime?\n  largeCount BigInt?\n  attachments Attachment[]" : ""}
}
${reversalFixtures ? `
model Attachment {
  id        Int     @id @default(autoincrement())
  productId Int
  product   Product @relation(fields: [productId], references: [id], onDelete: Cascade)
}
` : ""}

${auditLogPrismaModel(dialect)}
`;

/** Every column of Product, with record values. */
export const DETAILED: AuditCapture = { operations: ["INSERT", "UPDATE", "DELETE"], fields: ["id", "name", "status"], mode: "Detailed", summaryKeys: false };

/** An identifier quoted for `dialect`. */
export const q = (dialect: Dialect, name: string) => (dialect === "mysql" ? `\`${name}\`` : `"${name}"`);

function productSql(dialect: Dialect, reversalFixtures: boolean): string {
  if (!reversalFixtures) return PRODUCT_SQL[dialect];
  const quote = (name: string) => q(dialect, name);
  const tokenType = dialect === "mysql" ? "VARCHAR(255)" : "TEXT";
  const products = PRODUCT_SQL[dialect].replace("\n)", `,\n  ${quote("apiToken")} ${tokenType},\n  ${quote("createdAt")} ${tokenType},\n  ${quote("largeCount")} BIGINT\n)`);
  const engine = dialect === "mysql" ? " ENGINE=InnoDB" : "";
  return `${products}
CREATE TABLE ${quote("Attachment")} (
  ${quote("id")} INT PRIMARY KEY,
  ${quote("productId")} INT NOT NULL,
  FOREIGN KEY (${quote("productId")}) REFERENCES ${quote("Product")} (${quote("id")}) ON DELETE CASCADE
)${engine};`;
}

/** A provisioned database, the panel's client over it, and the panel's APIs. */
export interface PanelRig {
  database: TestDatabase;
  panel: ReturnType<typeof auditPanel>;
  /** A write through the panel's own client, outside any panel transaction. */
  writeOnPanelConnection: (statement: string) => Promise<void>;
  /** Replaces Product's capture triggers. */
  setCapture: (capture: AuditCapture) => Promise<void>;
  close: () => Promise<void>;
}

let prismaDir: string | undefined;
let rigCount = 0;

/** Installs the Prisma CLI and client generated panels use (network), once per test file. */
function prismaInstall(): string {
  if (prismaDir) return prismaDir;
  const dir = tempDir("panels-prisma");
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "audit-panels-prisma", private: true }));
  execFileSync("npm", ["install", "--no-audit", "--no-fund", `prisma@${PRISMA_VERSION}`, `@prisma/client@${PRISMA_VERSION}`], { cwd: dir, stdio: "pipe" });
  prismaDir = dir;
  return dir;
}

/**
 * A panel for `orm` and `api` over a fresh `dialect` database, capturing Product in Detailed mode.
 * `connections` sizes the panel client's pool: 1 makes every query reuse one connection.
 */
export async function openPanelRig(dialect: Dialect, orm: Orm, api: ApiLayer, connections: number, options: { reversalFixtures?: boolean } = {}): Promise<PanelRig> {
  const label = `${dialect}-${api}-${connections}-${++rigCount}`;
  const clientDir = orm === "prisma" ? path.join(prismaInstall(), `client-${label}`) : "";
  const reversalFixtures = options.reversalFixtures ?? false;
  const schemaText = orm === "prisma" ? prismaSchema(dialect, clientDir, reversalFixtures) : productSql(dialect, reversalFixtures);
  const dir = generatedProject({ orm, api, schema: schemaText, provider: dialect });
  const parsed = orm === "prisma" ? prismaParser(schemaFile(dir, orm)) : sqlParser(schemaFile(dir, orm), SQL_DIALECT[dialect]);
  const product = parsed.models.find((model) => model.name === "Product");
  if (!product) throw new Error("The generated schema is missing Product");
  const table = auditTableFromModel(product, parsed.models.map((model) => model.name));

  const database = dialect === "sqlite" ? openSqlite(path.join(tempDir("panels-sqlite"), "panel.db")) : await freshDatabase(dialect, connections);
  if (orm === "prisma") {
    const schema = path.join(prismaInstall(), `schema-${label}.prisma`);
    fs.writeFileSync(schema, schemaText);
    execFileSync(path.join(prismaInstall(), "node_modules", ".bin", "prisma"), ["db", "push", "--schema", schema], {
      cwd: prismaInstall(),
      stdio: "pipe",
      env: { ...process.env, DATABASE_URL: database.url },
    });
  } else {
    await database.exec(schemaText);
    await database.exec(auditLogSql(dialect));
  }
  const setCapture = async (capture: AuditCapture) => {
    const statements = auditTriggerSql(dialect, table, capture);
    for (const statement of statements.drop) await database.exec(statement);
    for (const statement of statements.create) await database.exec(statement);
    // Recorded for the panel, as \`acaraje triggers sync\` does.
    const catalog = normalizeCatalog(dialect, await database.query(CATALOG_QUERIES[dialect]));
    writeParsedTriggersFile({ status: "verified", inspectedAt: "2026-12-11T10:00:00.000Z", catalog }, dir);
  };
  await setCapture(DETAILED);

  if (orm === "prisma") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaClient } = require(clientDir);
    const url = dialect === "sqlite" ? database.url : `${database.url}?connection_limit=${connections}`;
    const prisma = new PrismaClient({ datasources: { db: { url } } });
    return {
      database,
      panel: auditPanel({ dir, api, model: "Product", client: { "@/lib/prisma": { prisma } }, readRow: (id) => prisma.product.findUniqueOrThrow({ where: { id } }) }),
      writeOnPanelConnection: async (statement) => void (await prisma.$executeRawUnsafe(statement)),
      setCapture,
      close: async () => {
        await prisma.$disconnect();
        await database.close();
      },
    };
  }
  const db = database.db;
  return {
    database,
    panel: auditPanel({ dir, api, model: "Product", client: { "@/lib/db": { db } }, readRow: (id) => db.selectFrom("Product").selectAll().where("id", "=", id).executeTakeFirstOrThrow() }),
    writeOnPanelConnection: async (statement) => void (await sql.raw(statement).execute(db)),
    setCapture,
    close: () => database.close(),
  };
}

/** A call's body, after checking it succeeded. */
export function ok(answer: { status: number; body: any }): any {
  if (answer.status >= 300) throw new Error(`The panel answered ${answer.status}: ${answer.body?.error}`);
  return answer.body;
}
