import fs from "fs";
import os from "os";
import path from "path";

import { initDesignFile, NO_PROTECTED_ROUTES_WARNING } from "../src/shared/design-init";
import { readDesignConfig } from "../src/shared/design-config";

const PRISMA_FIXTURE = path.join(__dirname, "sampleDBs", "schema.prisma");
const SQLITE_FIXTURE = path.join(__dirname, "sampleDBs", "schema.sqlite.sql");

const tmpDirs: string[] = [];
function project(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-design-init-"));
  tmpDirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("initDesignFile", () => {
  test("writes a valid design for a generated Prisma + tRPC project, with no protected routes", () => {
    const dir = project({
      "prisma/schema.prisma": fs.readFileSync(PRISMA_FIXTURE, "utf-8"),
      "lib/prisma.ts": "",
      "app/backoffice/crud/page.tsx": "",
      "acaraje.config.json": JSON.stringify({ api: "trpc" }),
      "docker-compose.yml": "",
      ".env": "DATABASE_PROVIDER=postgresql\nMINIO_BUCKET=acaraje-dev\n",
    });

    const result = initDesignFile(dir);

    expect(result.ok).toBe(true);
    expect(readDesignConfig(dir)).toEqual({
      ok: true,
      config: {
        PANEL: { config: { name: "backoffice", api: "trpc", docker: true, routes: { protected: [] } } },
        DATABASE: { config: { orm: "prisma", schemaPath: "/prisma" } },
        STORAGE: { enable: true, config: { provider: "minio" } },
      },
    });
  });

  test("detects a pure-SQL project's provider, custom schema folder and GCS storage", () => {
    const dir = project({
      "db/schema.sql": fs.readFileSync(SQLITE_FIXTURE, "utf-8"),
      "lib/db.ts": "",
      ".env": "DATABASE_PROVIDER=sqlite\nGCS_BUCKET=acaraje-dev\n",
    });

    const result = initDesignFile(dir);

    expect(result.ok && result.config).toEqual({
      PANEL: { config: { name: "Acaraje", api: "rest", docker: false, routes: { protected: [] } } },
      DATABASE: { config: { orm: "pure-sql", provider: "sqlite", schemaPath: "/db" } },
      STORAGE: { enable: true, config: { provider: "gcs" } },
    });
  });

  test("falls back to lib/db.ts's dialect when .env is missing", () => {
    const dir = project({
      "database/schema.sql": fs.readFileSync(SQLITE_FIXTURE, "utf-8"),
      "lib/db.ts": "const dialect = new MysqlDialect({});",
    });

    const result = initDesignFile(dir);

    expect(result.ok && result.config.DATABASE.config).toEqual({
      orm: "pure-sql",
      provider: "mysql",
      schemaPath: "/database",
    });
  });

  test("never replaces an existing acaraje-design.json", () => {
    const existing = JSON.stringify({ DATABASE: { config: { orm: "prisma" } }, PANEL: { config: { routes: { protected: ["User"] } } } });
    const dir = project({ "prisma/schema.prisma": "", "acaraje-design.json": existing });

    const result = initDesignFile(dir);

    expect(result).toEqual({ ok: false, reason: expect.stringContaining("already exists") });
    expect(fs.readFileSync(path.join(dir, "acaraje-design.json"), "utf-8")).toBe(existing);
  });

  test("stops without writing anything when no schema can be found", () => {
    const dir = project({ "README.md": "" });

    const result = initDesignFile(dir);

    expect(result).toEqual({ ok: false, reason: expect.stringContaining("schema.prisma or schema.sql") });
    expect(fs.existsSync(path.join(dir, "acaraje-design.json"))).toBe(false);
  });
});

describe("acaraje design --init", () => {
  async function runDesign(opts: Record<string, unknown>, cwd: string) {
    jest.resetModules();
    const prompts = {
      intro: jest.fn(),
      outro: jest.fn(),
      cancel: jest.fn(),
      log: { success: jest.fn(), warn: jest.fn() },
    };
    jest.doMock("@clack/prompts", () => prompts);
    const exitCodes: (number | undefined)[] = [];
    const exit = jest.spyOn(process, "exit").mockImplementation(((code?: number) => {
      exitCodes.push(code);
      throw new Error(`exit ${code}`);
    }) as never);

    const originalCwd = process.cwd();
    process.chdir(cwd);
    try {
      await require("../src/commands/design").default(opts);
    } catch (error) {
      if (!String(error).includes("exit")) throw error;
    } finally {
      process.chdir(originalCwd);
      exit.mockRestore();
    }
    return { prompts, exitCodes };
  }

  test("creates the file without asking anything and warns that no routes are protected", async () => {
    const dir = project({ "prisma/schema.prisma": fs.readFileSync(PRISMA_FIXTURE, "utf-8") });

    const { prompts, exitCodes } = await runDesign({ init: true }, dir);

    expect(exitCodes).toEqual([]);
    expect(fs.existsSync(path.join(dir, "acaraje-design.json"))).toBe(true);
    expect(prompts.log.warn).toHaveBeenCalledWith(NO_PROTECTED_ROUTES_WARNING);
  });

  test("exits with an error instead of overwriting an existing file", async () => {
    const dir = project({ "prisma/schema.prisma": "", "acaraje-design.json": "{}" });

    const { prompts, exitCodes } = await runDesign({ init: true }, dir);

    expect(exitCodes).toEqual([1]);
    expect(prompts.cancel).toHaveBeenCalledWith(expect.stringContaining("already exists"));
    expect(fs.readFileSync(path.join(dir, "acaraje-design.json"), "utf-8")).toBe("{}");
  });

  test("points to --init when run without it", async () => {
    const dir = project();

    const { prompts, exitCodes } = await runDesign({}, dir);

    expect(exitCodes).toEqual([1]);
    expect(prompts.cancel).toHaveBeenCalledWith(expect.stringContaining("npx acaraje design --init"));
  });
});
