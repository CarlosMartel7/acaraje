/**
 * Trigger inspection from the CLI: the generated scripts/acaraje-triggers.ts runs only the dialect's
 * catalog SELECT through the panel's own database client and keeps credentials out of its errors;
 * refreshParsedTriggers records a verified catalog in lib/parsed-triggers.ts, and a failed inspection
 * keeps the last verified file (or explains why triggers are unavailable).
 */
import fs from "fs";
import os from "os";
import path from "path";

import { CATALOG_QUERIES, TRIGGER_DIALECTS, managedTriggerMarker } from "../src/triggers/catalog";
import { inspectTriggerCatalog, redactCredentials, refreshParsedTriggers, TRIGGERS_SCRIPT } from "../src/triggers/inspect";
import { PARSED_TRIGGERS_FILE, readParsedTriggers, writeParsedTriggersFile } from "../src/triggers/parsed-triggers";
import { generateTriggers, NOT_INSPECTED_REASON } from "../src/steps/generate-triggers";
import { NodeRunner, PROJECT_SCRIPT_OUTPUT_LIMIT } from "../src/shared/project-script";
import { TRIGGERS_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-triggers";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";
import { typeCheckPanel } from "./helpers/type-check";

jest.setTimeout(120000);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  cleanupProjects();
});

function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-trigger-inspection-"));
  tmpDirs.push(dir);
  return dir;
}

function withTsx(dir: string = tmp()): string {
  fs.mkdirSync(path.join(dir, "node_modules", "tsx", "dist"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "package.json"), JSON.stringify({ bin: { tsx: "./dist/cli.mjs" } }));
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), "");
  return dir;
}

/**
 * Runs the generated script's `inspect` command in-process (loaded from the project's own file) and
 * returns the result line it printed.
 */
async function runGeneratedScript(dir: string, stubs: Record<string, unknown>): Promise<any> {
  const output: string[] = [];
  const argv = process.argv;
  const write = process.stdout.write;
  const exit = process.exit;
  const loadEnvFile = process.loadEnvFile;
  try {
    const exited = new Promise<void>((resolve) => {
      process.exit = ((() => resolve()) as unknown) as typeof process.exit;
    });
    process.argv = ["node", TRIGGERS_SCRIPT, "inspect"];
    process.stdout.write = ((chunk: string) => {
      output.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    process.loadEnvFile = () => {
      throw new Error("no .env");
    };
    loadGeneratedModule(dir, TRIGGERS_SCRIPT, stubs);
    await exited;
  } finally {
    process.argv = argv;
    process.stdout.write = write;
    process.exit = exit;
    process.loadEnvFile = loadEnvFile;
  }
  const line = output.join("").split("\n").find((candidate) => candidate.startsWith(TRIGGERS_SCRIPT_RESULT_MARKER));
  return JSON.parse(line!.slice(TRIGGERS_SCRIPT_RESULT_MARKER.length));
}

describe("scripts/acaraje-triggers.ts", () => {
  test("a pure-SQL panel reads the SQLite catalog through its Kysely client", async () => {
    const dir = tmp();
    generateTriggers("Acaraje", "sqlite", "pure-sql", dir);
    const { db } = createSqliteKysely(`
CREATE TABLE "User" (id INTEGER PRIMARY KEY, email TEXT);
CREATE TRIGGER audit_user AFTER INSERT ON "User" BEGIN /* ${managedTriggerMarker("audit", 1)} */ SELECT 1; END;
`);
    const destroy = jest.spyOn(db, "destroy");

    const result = await runGeneratedScript(dir, { "@/lib/db": { db } });

    expect(result).toEqual({ ok: true, dialect: "sqlite", rows: [expect.objectContaining({ name: "audit_user", table_name: "User" })] });
    expect(destroy).toHaveBeenCalled();
  });

  test.each(TRIGGER_DIALECTS)("a Prisma %s panel runs only the catalog SELECT, and converts BigInt", async (dialect) => {
    const dir = tmp();
    generateTriggers("Acaraje", dialect, "prisma", dir);
    const prisma = {
      $queryRawUnsafe: jest.fn(async () => [{ name: "t", table_name: "User", type_bits: BigInt(7) }]),
      $disconnect: jest.fn(async () => undefined),
    };

    const result = await runGeneratedScript(dir, { "@/lib/prisma": { prisma } });

    expect(prisma.$queryRawUnsafe.mock.calls).toEqual([[CATALOG_QUERIES[dialect]]]);
    expect(prisma.$disconnect).toHaveBeenCalled();
    expect(result).toEqual({ ok: true, dialect, rows: [{ name: "t", table_name: "User", type_bits: "7" }] });
  });

  test("reports a failed read without the database URL or URL credentials", async () => {
    const dir = tmp();
    generateTriggers("Acaraje", "postgresql", "prisma", dir);
    const url = "postgresql://admin:s3cret@db.internal:5432/app";
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url;
    try {
      const prisma = {
        $queryRawUnsafe: jest.fn(async () => {
          throw new Error(`permission denied for table pg_trigger (${url}); retried mysql://root:pw@other/db`);
        }),
        $disconnect: jest.fn(async () => undefined),
      };

      const result = await runGeneratedScript(dir, { "@/lib/prisma": { prisma } });

      expect(result).toEqual({ ok: false, error: "permission denied for table pg_trigger ([DATABASE_URL]); retried mysql://[redacted]@other/db" });
      expect(prisma.$disconnect).toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });
});

describe("refreshParsedTriggers", () => {
  const now = () => new Date("2026-12-07T10:00:00.000Z");
  const answer = (result: unknown): NodeRunner => () => ({ exitCode: 0, stdout: `log line\n${TRIGGERS_SCRIPT_RESULT_MARKER}${JSON.stringify(result)}\n`, stderr: "" });
  const sqliteRows = [{ name: "touch", table_name: "User", definition: "CREATE TRIGGER touch AFTER UPDATE ON User BEGIN SELECT 1; END" }];

  test("records the verified catalog in lib/parsed-triggers.ts", () => {
    const dir = withTsx();
    const run = jest.fn(answer({ ok: true, dialect: "sqlite", rows: sqliteRows }));

    const result = refreshParsedTriggers("sqlite", { baseDir: dir, run, now });

    expect(run).toHaveBeenCalledWith([expect.stringContaining("tsx"), TRIGGERS_SCRIPT, "inspect"], { cwd: dir, input: undefined, maxOutput: PROJECT_SCRIPT_OUTPUT_LIMIT });
    expect(result).toMatchObject({ ok: true, catalog: { triggers: [{ name: "touch", timing: "AFTER", events: ["UPDATE"] }] } });
    expect(readParsedTriggers(dir)).toEqual({ status: "verified", inspectedAt: "2026-12-07T10:00:00.000Z", catalog: (result as any).catalog });
  });

  test("keeps the last verified file when inspection fails", () => {
    const dir = withTsx();
    refreshParsedTriggers("sqlite", { baseDir: dir, run: answer({ ok: true, dialect: "sqlite", rows: sqliteRows }), now });
    const before = fs.readFileSync(path.join(dir, PARSED_TRIGGERS_FILE), "utf-8");

    const result = refreshParsedTriggers("sqlite", { baseDir: dir, run: answer({ ok: false, error: "SQLITE_CANTOPEN" }) });

    expect(result).toEqual({ ok: false, error: "SQLITE_CANTOPEN", kept: { status: "verified", inspectedAt: "2026-12-07T10:00:00.000Z" } });
    expect(fs.readFileSync(path.join(dir, PARSED_TRIGGERS_FILE), "utf-8")).toBe(before);
  });

  test("without a verified file, says why the triggers are unavailable", () => {
    const dir = withTsx();
    generateTriggers("Acaraje", "mysql", "pure-sql", dir);
    expect(readParsedTriggers(dir)).toEqual({ status: "unavailable", reason: NOT_INSPECTED_REASON });

    const result = refreshParsedTriggers("mysql", { baseDir: dir, run: answer({ ok: false, error: "Access denied" }) });

    expect(result).toEqual({ ok: false, error: "Access denied", kept: { status: "unavailable" } });
    expect(readParsedTriggers(dir)).toEqual({ status: "unavailable", reason: "Access denied" });
  });

  test("reports a missing tsx, a crash and a dialect mismatch as failures", () => {
    expect(inspectTriggerCatalog("sqlite", { baseDir: tmp(), run: answer({}) })).toEqual({ ok: false, error: expect.stringContaining("tsx is not installed") });

    const crashed: NodeRunner = () => ({ exitCode: 1, stdout: "", stderr: "Error: connect ECONNREFUSED" });
    expect(inspectTriggerCatalog("sqlite", { baseDir: withTsx(), run: crashed })).toEqual({ ok: false, error: expect.stringContaining("ECONNREFUSED") });

    expect(inspectTriggerCatalog("postgresql", { baseDir: withTsx(), run: answer({ ok: true, dialect: "mysql", rows: [] }) })).toEqual({
      ok: false,
      error: expect.stringContaining("inspected a mysql database, but the panel uses postgresql"),
    });
  });

  test("keeps the project's database URL out of a crash's output", () => {
    const dir = withTsx();
    fs.writeFileSync(path.join(dir, ".env"), 'DATABASE_URL="mysql://app:hunter2@localhost:3306/app"\n');
    const crashed: NodeRunner = () => ({ exitCode: 1, stdout: "", stderr: "Error: Access denied at mysql://app:hunter2@localhost:3306/app" });

    const result = inspectTriggerCatalog("mysql", { baseDir: dir, run: crashed });

    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(redactCredentials("postgres://u:p@h/db and https://example.com", dir)).toBe("postgres://[redacted]@h/db and https://example.com");
  });
});

describe("generateTriggers", () => {
  test("keeps a verified lib/parsed-triggers.ts when the panel is generated again", () => {
    const dir = tmp();
    const verified: Triggers.ParsedTriggers = {
      status: "verified",
      inspectedAt: "2026-12-07T10:00:00.000Z",
      catalog: { dialect: "sqlite", triggers: [], capabilities: [], unidentified: 0 },
    };
    writeParsedTriggersFile(verified, dir);

    generateTriggers("Acaraje", "sqlite", "pure-sql", dir);

    expect(readParsedTriggers(dir)).toEqual(verified);
  });

  test.each([["prisma"], ["pure-sql"]] as const)("the %s files type-check in the panel", (orm) => {
    const dir = generatedProject({ orm });
    generateTriggers("Acaraje", "sqlite", orm, dir);
    expect(typeCheckPanel(dir)).toBe("");
    writeParsedTriggersFile({
      status: "verified",
      inspectedAt: "2026-12-07T10:00:00.000Z",
      catalog: {
        dialect: "sqlite",
        triggers: [{ id: "/User/t", name: "t", schema: null, table: "User", timing: null, events: [], level: "ROW", enabled: null, definition: null, function: null, ownership: { managed: true, kind: "audit", version: 1, evidence: "definition" }, missing: ["timing", "events", "definition"] }],
        capabilities: ["x"],
        unidentified: 0,
      },
    }, dir);
    expect(typeCheckPanel(dir)).toBe("");
  });
});
