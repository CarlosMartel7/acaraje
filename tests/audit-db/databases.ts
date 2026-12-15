import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { Kysely, MysqlDialect, PostgresDialect, SqliteDialect, sql } from "kysely";

// Real PostgreSQL and MySQL servers for the opt-in Audit Logs database checks, each in its own
// Docker container on a free local port (the images generated panels' docker-compose.yml uses),
// plus SQLite files through Node's own node:sqlite. Every check gets a fresh database.

export type Dialect = "postgresql" | "mysql" | "sqlite";

export const DIALECTS: Dialect[] = ["postgresql", "mysql", "sqlite"];

/** One fresh database: raw statements, rows, and a Kysely client over it. */
export interface TestDatabase {
  dialect: Dialect;
  /** The connection URL a project would put in DATABASE_URL. */
  url: string;
  /** Runs SQL that may hold several statements (DDL, trigger bodies). */
  exec(statements: string): Promise<void>;
  /** Runs one statement with `?` placeholders and returns its rows. */
  query(statement: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
  db: Kysely<any>;
  close(): Promise<void>;
}

const PASSWORD = "audit-db-password";
const IMAGES = { postgresql: "postgres:16-alpine", mysql: "mysql:8" };
const containers: string[] = [];
const tmpDirs: string[] = [];

function docker(args: string[]): string {
  return execFileSync("docker", args, { encoding: "utf-8" }).trim();
}

async function retry<T>(attempt: () => Promise<T>, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

type Server = { dialect: "postgresql" | "mysql"; port: number };
const servers = new Map<"postgresql" | "mysql", Promise<Server>>();

function startServer(dialect: "postgresql" | "mysql"): Promise<Server> {
  const existing = servers.get(dialect);
  if (existing) return existing;
  const started = (async () => {
    const env = dialect === "postgresql" ? ["-e", `POSTGRES_PASSWORD=${PASSWORD}`] : ["-e", `MYSQL_ROOT_PASSWORD=${PASSWORD}`];
    const innerPort = dialect === "postgresql" ? 5432 : 3306;
    const id = docker(["run", "-d", "--rm", ...env, "-p", `127.0.0.1::${innerPort}`, IMAGES[dialect]]);
    containers.push(id);
    const port = Number(docker(["port", id, String(innerPort)]).split("\n")[0].split(":").pop());
    const server = { dialect, port };
    // MySQL restarts once while it initializes: wait until a query succeeds.
    await retry(async () => {
      const probe = await connect(server, dialect === "postgresql" ? "postgres" : "mysql");
      await probe.close();
    }, 120_000);
    return server;
  })();
  servers.set(dialect, started);
  return started;
}

function serverUrl(server: Server, database: string): string {
  return server.dialect === "postgresql"
    ? `postgresql://postgres:${PASSWORD}@127.0.0.1:${server.port}/${database}`
    : `mysql://root:${PASSWORD}@127.0.0.1:${server.port}/${database}`;
}

// `?` placeholders become pg's $1, $2, ... outside quoted text.
function numbered(statement: string): string {
  let index = 0;
  return statement.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\?/g, (match) => (match === "?" ? `$${++index}` : match));
}

async function connect(server: Server, database: string, connections = 4): Promise<TestDatabase> {
  const url = serverUrl(server, database);
  if (server.dialect === "postgresql") {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Pool } = require("pg");
    const pool = new Pool({ connectionString: url, max: connections });
    await pool.query("SELECT 1");
    return {
      dialect: "postgresql",
      url,
      exec: async (statements) => void (await pool.query(statements)),
      query: async (statement, params = []) => (await pool.query(numbered(statement), params)).rows,
      db: new Kysely<any>({ dialect: new PostgresDialect({ pool }) }),
      close: () => pool.end(),
    };
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mysql = require("mysql2");
  // The local container answers with MySQL 8's default caching_sha2_password over plain TCP.
  const pool = mysql.createPool({ uri: url, connectionLimit: connections, multipleStatements: true, allowPublicKeyRetrieval: true });
  const promisePool = pool.promise();
  await promisePool.query("SELECT 1");
  return {
    dialect: "mysql",
    url,
    exec: async (statements) => void (await promisePool.query(statements)),
    query: async (statement, params = []) => {
      const [rows] = await promisePool.query(statement, params);
      return Array.isArray(rows) ? rows : [];
    },
    db: new Kysely<any>({ dialect: new MysqlDialect({ pool }) }),
    close: () => promisePool.end(),
  };
}

let databaseCount = 0;

/**
 * A fresh, empty database on a server started for this test run (or a new SQLite file, always one
 * connection). \`connections\` sizes the client's pool: 1 makes every query reuse one connection.
 */
export async function freshDatabase(dialect: Dialect, connections = 4): Promise<TestDatabase> {
  const name = `audit_${process.pid}_${++databaseCount}`;
  if (dialect === "sqlite") return openSqlite(path.join(tempDir("sqlite"), `${name}.db`));
  const server = await startServer(dialect);
  const admin = await connect(server, dialect === "postgresql" ? "postgres" : "mysql");
  await admin.exec(`CREATE DATABASE ${name}`);
  await admin.close();
  return connect(server, name, connections);
}

/** A SQLite database file, through node:sqlite (the same SQLite every driver embeds). */
export function openSqlite(file: string): TestDatabase {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite");
  const sqlite = new DatabaseSync(file);
  const database = {
    prepare(statement: string) {
      const prepared = sqlite.prepare(statement);
      return {
        reader: prepared.columns().length > 0,
        all: (params: readonly unknown[]) => prepared.all(...params),
        run: (params: readonly unknown[]) => prepared.run(...params),
        iterate: (params: readonly unknown[]) => prepared.iterate(...params),
      };
    },
    close() {},
  };
  return {
    dialect: "sqlite",
    url: `file:${file}`,
    exec: async (statements) => sqlite.exec(statements),
    query: async (statement, params = []) => {
      const prepared = sqlite.prepare(statement);
      if (prepared.columns().length > 0) return prepared.all(...params);
      prepared.run(...params);
      return [];
    },
    db: new Kysely<any>({ dialect: new SqliteDialect({ database: database as any }) }),
    close: async () => sqlite.close(),
  };
}

export function tempDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-audit-db-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

/** Stops every container and removes every temporary folder this run created. */
export function stopDatabases(): void {
  for (const id of containers.splice(0)) {
    try {
      docker(["rm", "-f", id]);
    } catch {
      // Already gone.
    }
  }
  servers.clear();
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

/** Column names of a table, from the database's own catalog. */
export async function tableColumns(database: TestDatabase, table: string): Promise<string[]> {
  if (database.dialect === "sqlite") {
    return (await database.query(`SELECT name FROM pragma_table_info(?)`, [table])).map((row) => String(row.name));
  }
  const rows = await sql<{ column_name: string }>`
    SELECT column_name AS column_name FROM information_schema.columns
    WHERE table_name = ${table} AND table_schema = ${database.dialect === "postgresql" ? sql`current_schema()` : sql`database()`}
  `.execute(database.db);
  return rows.rows.map((row) => row.column_name);
}
