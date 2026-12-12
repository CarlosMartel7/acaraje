import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

import { ApiLayer } from "../../src/shared/api-layer";
import { CATALOG_QUERIES, normalizeCatalog } from "../../src/triggers/catalog";
import { writeParsedTriggersFile } from "../../src/triggers/parsed-triggers";
import { auditPanel } from "../helpers/audit-panel";
import { generatedProject } from "../helpers/generated-project";
import { Dialect, TestDatabase, freshDatabase, openSqlite, tempDir } from "../audit-db/databases";

// A generated panel over a real database, for the Bulk Update end-to-end tests in tests/bulk-db:
// one table, Employee, provisioned the way a project would (its SQL, or its Prisma model through
// `prisma db push`), a trigger that normalizes nicknames, recorded in lib/parsed-triggers.ts as
// `acaraje triggers sync` would, and project-specific update rules in the model's BULK_RULES. The
// panel's own handlers run over the project's client, Prisma or Kysely (tests/helpers/audit-panel.ts).

export type Orm = "prisma" | "pure-sql";

// The Prisma version generated panels depend on (templates/config/package.json.ts).
const PRISMA_VERSION = "5.22.0";

// One column per line, the layout the SQL schema parser reads.
const EMPLOYEE_SQL: Record<Dialect, string> = {
  postgresql: `CREATE TABLE "Employee" (
  "id" SERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "email" VARCHAR(191) NOT NULL UNIQUE,
  "nickname" TEXT,
  "salary" DECIMAL(10,2) NOT NULL,
  "reviewedOn" DATE
);`,
  mysql: `CREATE TABLE \`Employee\` (
  \`id\` INT AUTO_INCREMENT PRIMARY KEY,
  \`name\` VARCHAR(255) NOT NULL,
  \`email\` VARCHAR(191) NOT NULL UNIQUE,
  \`nickname\` VARCHAR(64),
  \`salary\` DECIMAL(10,2) NOT NULL,
  \`reviewedOn\` DATE
) ENGINE=InnoDB;`,
  sqlite: `CREATE TABLE "Employee" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "nickname" TEXT,
  "salary" DECIMAL NOT NULL,
  "reviewedOn" DATE
);`,
};

// Prisma has no date-only type on SQLite, so that panel has no reviewedOn.
const prismaSchema = (dialect: Dialect, clientDir: string) => `datasource db {
  provider = "${dialect}"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
  output   = "${clientDir}"
}

model Employee {
  id         Int       @id @default(autoincrement())
  name       String
  email      String    @unique
  nickname   String?
  salary     Decimal   ${dialect === "sqlite" ? "" : "@db.Decimal(10, 2)"}
  ${dialect === "sqlite" ? "" : "reviewedOn DateTime? @db.Date"}
}
`;

/** Upper-cases every nickname written. SQLite can't rewrite NEW, so its trigger updates the row again. */
export const NORMALIZE_TRIGGER = "normalize_nickname";
const NORMALIZE_SQL: Record<Dialect, string[]> = {
  postgresql: [
    `CREATE FUNCTION normalize_nickname() RETURNS trigger AS $$ BEGIN NEW."nickname" := upper(NEW."nickname"); RETURN NEW; END $$ LANGUAGE plpgsql`,
    `CREATE TRIGGER normalize_nickname BEFORE UPDATE ON "Employee" FOR EACH ROW EXECUTE FUNCTION normalize_nickname()`,
  ],
  mysql: ["CREATE TRIGGER normalize_nickname BEFORE UPDATE ON `Employee` FOR EACH ROW SET NEW.nickname = UPPER(NEW.nickname)"],
  sqlite: [
    `CREATE TRIGGER normalize_nickname AFTER UPDATE OF "nickname" ON "Employee" BEGIN UPDATE "Employee" SET "nickname" = upper(NEW."nickname") WHERE "id" = NEW."id"; END`,
  ],
};

/** Refuses a record renamed "boom", partway through a batch: the database must roll the batch back. */
export const REFUSE_SQL: Record<Dialect, { create: string[]; drop: string[] }> = {
  postgresql: {
    create: [
      `CREATE FUNCTION refuse_boom() RETURNS trigger AS $$ BEGIN IF NEW."name" = 'boom' THEN RAISE EXCEPTION 'boom refused'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`,
      `CREATE TRIGGER refuse_boom BEFORE UPDATE ON "Employee" FOR EACH ROW EXECUTE FUNCTION refuse_boom()`,
    ],
    drop: [`DROP TRIGGER refuse_boom ON "Employee"`, "DROP FUNCTION refuse_boom()"],
  },
  mysql: {
    create: ["CREATE TRIGGER refuse_boom BEFORE UPDATE ON `Employee` FOR EACH ROW BEGIN IF NEW.name = 'boom' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'boom refused'; END IF; END"],
    drop: ["DROP TRIGGER refuse_boom"],
  },
  sqlite: {
    create: [`CREATE TRIGGER refuse_boom BEFORE UPDATE ON "Employee" WHEN NEW."name" = 'boom' BEGIN SELECT RAISE(ABORT, 'boom refused'); END`],
    drop: ["DROP TRIGGER refuse_boom"],
  },
};

/**
 * Silently skips the update of a record renamed "frozen" (the statement succeeds, the row stays):
 * a BEFORE trigger returning NULL on PostgreSQL, RAISE(IGNORE) on SQLite. MySQL's triggers can't
 * skip a row, only fail it, so it has none.
 */
export const SKIP_SQL: Record<Dialect, { create: string[]; drop: string[] } | null> = {
  postgresql: {
    create: [
      `CREATE FUNCTION skip_frozen() RETURNS trigger AS $$ BEGIN IF NEW."name" = 'frozen' THEN RETURN NULL; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`,
      `CREATE TRIGGER skip_frozen BEFORE UPDATE ON "Employee" FOR EACH ROW EXECUTE FUNCTION skip_frozen()`,
    ],
    drop: [`DROP TRIGGER skip_frozen ON "Employee"`, "DROP FUNCTION skip_frozen()"],
  },
  mysql: null,
  sqlite: {
    create: [`CREATE TRIGGER skip_frozen BEFORE UPDATE ON "Employee" WHEN NEW."name" = 'frozen' BEGIN SELECT RAISE(IGNORE); END`],
    drop: ["DROP TRIGGER skip_frozen"],
  },
};

/** Keeps the old name when a record is renamed "kept": the update runs and stores the value it already held. */
export const KEEP_SQL: Record<Dialect, { create: string[]; drop: string[] }> = {
  postgresql: {
    create: [
      `CREATE FUNCTION keep_name() RETURNS trigger AS $$ BEGIN IF NEW."name" = 'kept' THEN NEW."name" := OLD."name"; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`,
      `CREATE TRIGGER keep_name BEFORE UPDATE ON "Employee" FOR EACH ROW EXECUTE FUNCTION keep_name()`,
    ],
    drop: [`DROP TRIGGER keep_name ON "Employee"`, "DROP FUNCTION keep_name()"],
  },
  mysql: {
    create: ["CREATE TRIGGER keep_name BEFORE UPDATE ON `Employee` FOR EACH ROW BEGIN IF NEW.name = 'kept' THEN SET NEW.name = OLD.name; END IF; END"],
    drop: ["DROP TRIGGER keep_name"],
  },
  sqlite: {
    create: [`CREATE TRIGGER keep_name AFTER UPDATE OF "name" ON "Employee" WHEN NEW."name" = 'kept' BEGIN UPDATE "Employee" SET "name" = OLD."name" WHERE "id" = NEW."id"; END`],
    drop: ["DROP TRIGGER keep_name"],
  },
};

/** The project's own rule, as a developer adds it to BULK_RULES: large raises need approval. */
const RULES = `const BULK_RULES: BulkUpdateRules | null = {
  checkRow: async (_tx, { changes }) => (changes.salary !== undefined && Number(changes.salary) > 9000 ? "Salaries above 9000 need approval" : null),
};`;

/** An identifier quoted for `dialect`. */
export const q = (dialect: Dialect, name: string) => (dialect === "mysql" ? `\`${name}\`` : `"${name}"`);

export interface BulkRig {
  database: TestDatabase;
  panel: ReturnType<typeof auditPanel>;
  /** Whether the panel has the date-only reviewedOn field. */
  hasDate: boolean;
  close: () => Promise<void>;
}

let prismaDir: string | undefined;
let rigCount = 0;

/** Installs the Prisma CLI and client generated panels use (network), once per test file. */
function prismaInstall(): string {
  if (prismaDir) return prismaDir;
  const dir = tempDir("bulk-prisma");
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "bulk-panels-prisma", private: true }));
  execFileSync("npm", ["install", "--no-audit", "--no-fund", `prisma@${PRISMA_VERSION}`, `@prisma/client@${PRISMA_VERSION}`], { cwd: dir, stdio: "pipe" });
  prismaDir = dir;
  return dir;
}

/** Puts the project's rule in every generated BULK_RULES declaration of the panel. */
function addProjectRules(dir: string): void {
  const declaration = "const BULK_RULES: BulkUpdateRules | null = {};";
  let found = 0;
  const visit = (folder: string) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (file.endsWith(".ts") && fs.readFileSync(file, "utf-8").includes(declaration)) {
        fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(declaration, RULES));
        found++;
      }
    }
  };
  for (const folder of ["app", "server"]) if (fs.existsSync(path.join(dir, folder))) visit(path.join(dir, folder));
  if (found === 0) throw new Error("The panel has no BULK_RULES declaration to add the project's rules to");
}

/** A panel for `orm` and `api` over a fresh `dialect` database, with Employee and its trigger. */
export async function openBulkRig(dialect: Dialect, orm: Orm, api: ApiLayer): Promise<BulkRig> {
  const label = `${dialect}-${orm}-${api}-${++rigCount}`;
  const clientDir = orm === "prisma" ? path.join(prismaInstall(), `client-${label}`) : "";
  const schemaText = orm === "prisma" ? prismaSchema(dialect, clientDir) : EMPLOYEE_SQL[dialect];
  const dir = generatedProject({ orm, api, schema: schemaText, provider: dialect });
  addProjectRules(dir);

  const database = dialect === "sqlite" ? openSqlite(path.join(tempDir("bulk-sqlite"), "panel.db")) : await freshDatabase(dialect);
  if (orm === "prisma") {
    const schema = path.join(prismaInstall(), `schema-${label}.prisma`);
    fs.writeFileSync(schema, schemaText);
    execFileSync(path.join(prismaInstall(), "node_modules", ".bin", "prisma"), ["db", "push", "--schema", schema], {
      cwd: prismaInstall(),
      stdio: "pipe",
      env: { ...process.env, DATABASE_URL: database.url },
    });
  } else {
    await database.exec(EMPLOYEE_SQL[dialect]);
  }
  for (const statement of NORMALIZE_SQL[dialect]) await database.exec(statement);
  // Recorded for the panel, as `acaraje triggers sync` does.
  const catalog = normalizeCatalog(dialect, await database.query(CATALOG_QUERIES[dialect]));
  writeParsedTriggersFile({ status: "verified", inspectedAt: "2026-12-11T10:00:00.000Z", catalog }, dir);

  const hasDate = !(orm === "prisma" && dialect === "sqlite");
  if (orm === "prisma") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PrismaClient } = require(clientDir);
    const prisma = new PrismaClient({ datasources: { db: { url: database.url } } });
    return {
      database,
      hasDate,
      panel: auditPanel({ dir, api, model: "Employee", client: { "@/lib/prisma": { prisma } }, readRow: (id) => prisma.employee.findUniqueOrThrow({ where: { id } }) }),
      close: async () => {
        await prisma.$disconnect();
        await database.close();
      },
    };
  }
  const db = database.db;
  return {
    database,
    hasDate,
    panel: auditPanel({
      dir,
      api,
      model: "Employee",
      client: { "@/lib/db": { db } },
      readRow: (id) => db.selectFrom("Employee").selectAll().where("id", "=", id).executeTakeFirstOrThrow(),
    }),
    close: () => database.close(),
  };
}

/** Runs each statement of a trigger change on the rig's database. */
export async function run(database: TestDatabase, statements: string[]): Promise<void> {
  for (const statement of statements) await database.exec(statement);
}
