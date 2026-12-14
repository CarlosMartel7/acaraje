import fs from "fs";
import os from "os";
import path from "path";

import { BETTER_AUTH_QUESTION, initDesignFile, NO_PROTECTED_ROUTES_WARNING } from "../src/shared/design-init";
import { readDesignConfig } from "../src/shared/design-config";

// What `design --init` writes for Better Auth: the standard configuration, in full, so the developer
// can edit every mapping in place.
const STANDARD_BETTER_AUTH_CONFIG = {
  mode: "better-auth",
  signIn: { identifiers: ["email"] },
  models: {
    user: {
      model: "User",
      fields: {
        name: "name",
        email: "email",
        emailVerified: "emailVerified",
        image: "image",
        createdAt: "createdAt",
        updatedAt: "updatedAt",
        username: "username",
        displayUsername: "displayUsername",
      },
    },
    session: {
      model: "Session",
      fields: {
        expiresAt: "expiresAt",
        token: "token",
        createdAt: "createdAt",
        updatedAt: "updatedAt",
        ipAddress: "ipAddress",
        userAgent: "userAgent",
        userId: "userId",
      },
    },
    account: {
      model: "Account",
      fields: {
        accountId: "accountId",
        providerId: "providerId",
        userId: "userId",
        accessToken: "accessToken",
        refreshToken: "refreshToken",
        idToken: "idToken",
        accessTokenExpiresAt: "accessTokenExpiresAt",
        refreshTokenExpiresAt: "refreshTokenExpiresAt",
        scope: "scope",
        password: "password",
        createdAt: "createdAt",
        updatedAt: "updatedAt",
      },
    },
    verification: {
      model: "Verification",
      fields: { identifier: "identifier", value: "value", expiresAt: "expiresAt", createdAt: "createdAt", updatedAt: "updatedAt" },
    },
  },
  hashing: { algorithm: "scrypt" },
  access: { field: "role", allowedValues: ["admin"] },
};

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
        PANEL: { config: { name: "backoffice", api: "trpc", docker: true, whiteboard: false, routes: { protected: [] } } },
        DATABASE: { config: { orm: "prisma", schemaPath: "/prisma" } },
        STORAGE: { enable: true, config: { provider: "minio" } },
        AUTH: { config: { mode: "env" } },
        FIELDS: { config: { mappings: [] } },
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
      PANEL: { config: { name: "Acaraje", api: "rest", docker: false, whiteboard: false, routes: { protected: [] } } },
      DATABASE: { config: { orm: "pure-sql", provider: "sqlite", schemaPath: "/db" } },
      STORAGE: { enable: true, config: { provider: "gcs" } },
      AUTH: { config: { mode: "env" } },
      FIELDS: { config: { mappings: [] } },
    });
  });

  test("detects Vercel Blob storage and its access mode from the generated storage config", () => {
    const dir = project({
      "database/schema.sql": fs.readFileSync(SQLITE_FIXTURE, "utf-8"),
      "lib/db.ts": "",
      "lib/storage/config.ts": 'export const VERCEL_BLOB_ACCESS: Storage.BlobAccess = "public";\nexport function getVercelBlobConfig() {}\n',
      ".env": "DATABASE_PROVIDER=sqlite\nBLOB_READ_WRITE_TOKEN=\n",
    });

    const result = initDesignFile(dir);

    expect(result.ok && result.config.STORAGE).toEqual({ enable: true, config: { provider: "vercel-blob", access: "public" } });
  });

  test("falls back to a private Vercel Blob store when only .env names Blob", () => {
    const dir = project({
      "database/schema.sql": fs.readFileSync(SQLITE_FIXTURE, "utf-8"),
      "lib/db.ts": "",
      ".env": "DATABASE_PROVIDER=sqlite\nBLOB_READ_WRITE_TOKEN=\n",
    });

    const result = initDesignFile(dir);

    expect(result.ok && result.config.STORAGE).toEqual({ enable: true, config: { provider: "vercel-blob", access: "private" } });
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

  test("writes the standard Better Auth section when asked to", () => {
    const dir = project({ "database/schema.sql": fs.readFileSync(SQLITE_FIXTURE, "utf-8"), ".env": "DATABASE_PROVIDER=sqlite\n" });

    const result = initDesignFile(dir, { betterAuth: true });

    expect(result.ok && result.config.AUTH).toEqual({ config: STANDARD_BETTER_AUTH_CONFIG });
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
  const CANCEL = Symbol("cancel");

  // `useBetterAuth` answers the Better Auth question; CANCEL cancels it.
  async function runDesign(opts: Record<string, unknown>, cwd: string, useBetterAuth: boolean | typeof CANCEL = false) {
    jest.resetModules();
    const prompts = {
      intro: jest.fn(),
      outro: jest.fn(),
      cancel: jest.fn(),
      confirm: jest.fn(async () => useBetterAuth),
      isCancel: jest.fn((value: unknown) => value === CANCEL),
      log: { success: jest.fn(), warn: jest.fn(), info: jest.fn() },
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

  test("asks only whether to use Better Auth, defaulting to No, and keeps .env sign-in when declined", async () => {
    const dir = project({ "prisma/schema.prisma": fs.readFileSync(PRISMA_FIXTURE, "utf-8") });

    const { prompts, exitCodes } = await runDesign({ init: true }, dir, false);

    expect(exitCodes).toEqual([]);
    expect(prompts.confirm).toHaveBeenCalledTimes(1);
    expect(prompts.confirm).toHaveBeenCalledWith({ message: BETTER_AUTH_QUESTION, initialValue: false });
    const design = readDesignConfig(dir);
    expect(design.ok && design.config.AUTH).toEqual({ config: { mode: "env" } });
    expect(prompts.log.warn).toHaveBeenCalledWith(NO_PROTECTED_ROUTES_WARNING);
  });

  test("writes the standard Better Auth configuration, every value spelled out, when accepted", async () => {
    const dir = project({ "prisma/schema.prisma": fs.readFileSync(PRISMA_FIXTURE, "utf-8") });

    const { prompts, exitCodes } = await runDesign({ init: true }, dir, true);

    expect(exitCodes).toEqual([]);
    const written = JSON.parse(fs.readFileSync(path.join(dir, "acaraje-design.json"), "utf-8"));
    expect(written.AUTH).toEqual({ config: STANDARD_BETTER_AUTH_CONFIG });
    expect(readDesignConfig(dir).ok).toBe(true);
    expect(prompts.log.info).toHaveBeenCalledWith(expect.stringContaining("AUTH.config"));
  });

  test("writes nothing when the Better Auth question is cancelled", async () => {
    const dir = project({ "prisma/schema.prisma": fs.readFileSync(PRISMA_FIXTURE, "utf-8") });

    const { exitCodes } = await runDesign({ init: true }, dir, CANCEL);

    expect(exitCodes).toEqual([1]);
    expect(fs.existsSync(path.join(dir, "acaraje-design.json"))).toBe(false);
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
