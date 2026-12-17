import fs from "fs";
import os from "os";
import path from "path";

import { writeLog } from "./logger";
import { AUTH_SCRIPT_RESULT_MARKER } from "../templates/scripts/acaraje-auth";
import { readParsedTriggers } from "../src/triggers/parsed-triggers";
import { PRISMA_STANDARD } from "./helpers/better-auth-fixtures";
import { installFakePrismaCli } from "./helpers/generated-project";
import { generateAgentGuidance } from "../src/steps/generate-agent-guidance";

const PRISMA_SCHEMA_FIXTURE = path.join(__dirname, "sampleDBs", "schema.prisma");
const SQLITE_SCHEMA_FIXTURE = path.join(__dirname, "sampleDBs", "schema.sqlite.sql");

// spawnSync answers with an empty, successful run by default: ts-poet's formatter probes the C
// library through it (detect-libc) when it loads.
jest.mock("child_process", () => ({ execSync: jest.fn(), spawnSync: jest.fn(() => ({ status: 0, stdout: "", stderr: "" })) }));

/**
 * init is meant to be run inside a project that already has a /prisma (or /database, for
 * pure-sql) directory holding the user's real schema — not a bare temp dir. Seed the scratch
 * outDir with that same layout before each run, so the folder actually shows up in the generated
 * output alongside everything init.ts produces. Returns the real on-disk file path (for setup/
 * assertions), separate from the "/prisma"-style folder value the mocked prompt answer uses —
 * init.ts is responsible for joining that folder with cwd and the schema filename itself.
 */
function seedPrismaSchema(outDir: string, fixture: string): string {
  const dir = path.join(outDir, "prisma");
  fs.mkdirSync(dir, { recursive: true });
  const schemaPath = path.join(dir, "schema.prisma");
  fs.copyFileSync(fixture, schemaPath);
  return schemaPath;
}

function seedSqlSchema(outDir: string, fixture: string): string {
  const dir = path.join(outDir, "database");
  fs.mkdirSync(dir, { recursive: true });
  const schemaPath = path.join(dir, "schema.sql");
  fs.copyFileSync(fixture, schemaPath);
  return schemaPath;
}

/**
 * `init.ts` calls every generate-*.ts step with no baseDir, so they all fall back to
 * process.cwd() — the only way to control where a real run lands is to chdir into a scratch
 * directory before invoking it. `prompts` (the p.group(...) call) is also created once at module
 * load time, so each scenario needs a fully fresh module instance via resetModules()+require().
 */
// The p.group mock from the most recent runInit(), so a test can inspect the prompt fields init
// passed in (e.g. that the API layer prompt is skipped when --api was given).
let lastGroupMock: jest.Mock;

// What the mocked spawnSync returns: the commands init runs in the project without a shell
// (prisma generate, scripts/acaraje-auth.ts through tsx).
type SpawnImpl = (file: string, args: string[], options: Record<string, unknown>) => { status: number | null; stdout?: string; stderr?: string };
let lastSpawnMock: jest.Mock;

async function runInit(
  answers: Record<string, unknown>,
  outDir: string,
  opts: Record<string, unknown> = {},
  spawnImpl: SpawnImpl = () => ({ status: 0, stdout: "", stderr: "" }),
) {
  jest.resetModules();
  lastGroupMock = jest.fn(() => Promise.resolve(answers));
  jest.doMock("@clack/prompts", () => ({
    group: lastGroupMock,
    confirm: jest.fn(() => false),
    isCancel: () => false,
    select: jest.fn(() => "prompted"),
    intro: jest.fn(),
    outro: jest.fn(),
    cancel: jest.fn(),
    log: { step: jest.fn(), success: jest.fn(), info: jest.fn(), warn: jest.fn() },
  }));

  const { execSync, spawnSync } = require("child_process") as { execSync: jest.Mock; spawnSync: jest.Mock };
  execSync.mockClear();
  spawnSync.mockReset();
  spawnSync.mockImplementation(spawnImpl);
  lastSpawnMock = spawnSync;

  const originalCwd = process.cwd();
  process.chdir(outDir);
  try {
    const initModule = require("../src/commands/init");
    await initModule.default(opts);
  } finally {
    process.chdir(originalCwd);
  }

  return execSync;
}

function exists(outDir: string, ...segments: string[]) {
  return fs.existsSync(path.join(outDir, ...segments));
}

function readJson(outDir: string, ...segments: string[]) {
  return JSON.parse(fs.readFileSync(path.join(outDir, ...segments), "utf-8"));
}

test("Data Import guidance preserves existing instructions and skill customizations", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-agent-guidance-"));
  try {
    const guide = path.join(dir, "AGENTS.md");
    const skillPath = ".agents/skills/acaraje-import-compatibility/SKILL.md";
    const skill = path.join(dir, skillPath);
    const customGuide = "# Project instructions\n\nUse the project's validation rules.\n";
    const customSkill = "# Customized import review\n";
    fs.writeFileSync(guide, customGuide);
    fs.mkdirSync(path.dirname(skill), { recursive: true });
    fs.writeFileSync(skill, customSkill);
    generateAgentGuidance(dir);
    generateAgentGuidance(dir);
    const updated = fs.readFileSync(guide, "utf8");
    expect(updated.startsWith(customGuide)).toBe(true);
    expect(updated.split(skillPath)).toHaveLength(2);
    expect(fs.readFileSync(skill, "utf8")).toBe(customSkill);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("prisma + docker", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-prisma-"));
  let execSync: jest.Mock;

  beforeAll(async () => {
    seedPrismaSchema(outDir, PRISMA_SCHEMA_FIXTURE);

    // "/prisma" is the real prompt's default answer — a project-relative folder, not a file
    // path. init.ts must join it with cwd + "schema.prisma" itself (this is a regression test
    // for exactly that: it used to pass schemaPath straight to prismaParser unjoined, which
    // crashed on every real run with ENOENT: no such file or directory, open '/prisma').
    execSync = await runInit(
      {
        name: "Acaraje",
        orm: "prisma",
        prov: undefined,
        schemaPath: "/prisma",
        storage: "minio",
        docker: true,
        username: "admin",
        password: "password",
      },
      outDir,
    );

    writeLog("init-prisma-docker", { outDir, files: fs.readdirSync(outDir) }, { output: outDir });
  });

  afterAll(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  test("leaves the pre-existing /prisma directory (with the user's schema) in place", () => {
    expect(exists(outDir, "prisma", "schema.prisma")).toBe(true);
  });

  test("creates the folder scaffold and generates CRUD routes from the parsed schema", () => {
    expect(exists(outDir, "app")).toBe(true);
    expect(exists(outDir, "app", "api", "crud", "User", "route.ts")).toBe(true);
  });

  test("generates storage, seeder, auth, and rest-of-api output", () => {
    expect(exists(outDir, "lib", "storage", "index.ts")).toBe(true);
    expect(exists(outDir, "lib", "seeder", "config.ts")).toBe(true);
    expect(exists(outDir, "lib", "auth", "index.ts")).toBe(true);
    expect(exists(outDir, "app", "api", "schemas", "route.ts")).toBe(true);
  });

  test("init installs discoverable, read-only Data Import review guidance", () => {
    const skillPath = ".agents/skills/acaraje-import-compatibility/SKILL.md";
    const guide = fs.readFileSync(path.join(outDir, "AGENTS.md"), "utf8");
    expect(guide).toContain(skillPath);
    const skill = fs.readFileSync(path.join(outDir, skillPath), "utf8");
    expect(skill).toContain("name: acaraje-import-compatibility");
    expect(skill).toContain("leave project code and database records untouched");
    expect(skill).toContain("app/api/import/<Model>/preview/route.ts");
    expect(skill).toContain("app/api/import/<Model>/commit/route.ts");
    expect(skill).toContain("Prisma delegates or Kysely inserts");
  });

  test("generates components and front-end pages under the sanitized project name", () => {
    expect(exists(outDir, "components", "ui", "button.tsx")).toBe(true);
    expect(exists(outDir, "app", "page.tsx")).toBe(true);
    expect(exists(outDir, "app", "acaraje", "dashboard", "page.tsx")).toBe(true);
  });

  test("generates config files, including docker-compose.yml since docker was true", () => {
    expect(exists(outDir, "package.json")).toBe(true);
    expect(exists(outDir, "docker-compose.yml")).toBe(true);
    const compose = fs.readFileSync(path.join(outDir, "docker-compose.yml"), "utf-8");
    // schema.prisma's datasource provider is postgresql, and storage was "minio".
    expect(compose).toContain("  postgres:");
    expect(compose).toContain("  minio:");
  });

  test("runs npm install and, since orm is prisma, prisma generate", () => {
    expect(execSync).toHaveBeenCalledWith("npm install", expect.objectContaining({ cwd: outDir }));
    expect(execSync).toHaveBeenCalledWith("npx prisma generate", expect.objectContaining({ cwd: outDir }));
  });

  test("runs prisma db push unconditionally, since orm is prisma", () => {
    expect(execSync).toHaveBeenCalledWith("npx prisma db push", expect.objectContaining({ cwd: outDir }));
  });

  test("records the basic installation's answers as the effective acaraje-design.json", () => {
    expect(readJson(outDir, "acaraje-design.json")).toEqual({
      PANEL: { config: { name: "Acaraje", api: "rest", docker: true, whiteboard: false, routes: { protected: [] } } },
      DATABASE: { config: { orm: "prisma", schemaPath: "/prisma" } },
      STORAGE: { enable: true, config: { provider: "minio" } },
      AUTH: { config: { mode: "env" } },
      FIELDS: { config: { mappings: [] } },
    });
  });

  test("keeps the admin credentials in .env, never in acaraje-design.json", () => {
    expect(fs.readFileSync(path.join(outDir, ".env"), "utf-8")).toContain("password");
    expect(fs.readFileSync(path.join(outDir, "acaraje-design.json"), "utf-8")).not.toMatch(/admin|password/);
  });

  test("defaults to the REST API layer when neither --api nor an api answer is given", () => {
    expect(readJson(outDir, "acaraje.config.json")).toEqual({ api: "rest" });
    expect(exists(outDir, "server", "trpc")).toBe(false);
    expect(exists(outDir, "app", "api", "trpc")).toBe(false);
    expect(readJson(outDir, "package.json").dependencies["@trpc/server"]).toBeUndefined();
  });
});

describe("prisma + trpc (via the --api flag)", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-prisma-trpc-"));

  beforeAll(async () => {
    seedPrismaSchema(outDir, PRISMA_SCHEMA_FIXTURE);
    await runInit(
      {
        name: "Acaraje",
        orm: "prisma",
        prov: undefined,
        schemaPath: "/prisma",
        storage: "minio",
        docker: true,
        username: "admin",
        password: "password",
      },
      outDir,
      { api: "trpc" },
    );

    writeLog("init-prisma-trpc", { outDir, files: fs.readdirSync(outDir) }, { output: outDir });
  });

  afterAll(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  test("skips the API layer prompt, since --api already answered it", () => {
    // Third p.group() call (after the install-mode and schema-source prompts) is init's own
    // buildPrompts(); its api field returns undefined (= skip).
    const restOfPrompts = lastGroupMock.mock.calls[2][0] as Record<string, () => unknown>;
    expect(restOfPrompts.api()).toBeUndefined();
  });

  test("persists the choice to acaraje.config.json", () => {
    expect(readJson(outDir, "acaraje.config.json")).toEqual({ api: "trpc" });
  });

  test("writes the tRPC server, the single /api/trpc route, and per-model crud handlers", () => {
    expect(exists(outDir, "server", "trpc", "init.ts")).toBe(true);
    expect(exists(outDir, "server", "trpc", "root.ts")).toBe(true);
    expect(exists(outDir, "app", "api", "trpc", "[trpc]", "route.ts")).toBe(true);
    expect(exists(outDir, "lib", "trpc", "client.ts")).toBe(true);
    expect(exists(outDir, "server", "trpc", "routers", "crud", "models", "User.ts")).toBe(true);
    for (const router of ["schemas", "relations", "stats", "seed", "drive"]) {
      expect(exists(outDir, "server", "trpc", "routers", `${router}.ts`)).toBe(true);
    }
  });

  test("writes no REST data routes — only auth, the file downloads and the import uploads stay REST", () => {
    // A file download is a plain HTTP response and an import upload a plain multipart request, not tRPC procedures.
    expect(fs.readdirSync(path.join(outDir, "app", "api")).sort()).toEqual(["auth", "drive", "export", "import", "trpc", "views"]);
    expect(fs.readdirSync(path.join(outDir, "app", "api", "drive"))).toEqual(["file"]);
    // A view's export is a download too; its rows and management are tRPC procedures.
    expect(fs.readdirSync(path.join(outDir, "app", "api", "views"))).toEqual(["export"]);
  });

  test("adds the tRPC packages to package.json", () => {
    const deps = readJson(outDir, "package.json").dependencies;
    expect(deps["@trpc/server"]).toBeDefined();
    expect(deps["@trpc/client"]).toBeDefined();
    expect(deps["@trpc/tanstack-react-query"]).toBeDefined();
  });
});

describe("pure-sql + trpc (via the prompt)", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-sql-trpc-"));

  beforeAll(async () => {
    seedSqlSchema(outDir, SQLITE_SCHEMA_FIXTURE);
    await runInit(
      {
        name: "Acaraje",
        orm: "pure-sql",
        prov: "sqlite",
        schemaPath: "/database",
        storage: "gcs",
        api: "trpc",
        docker: false,
        username: "admin",
        password: "password",
      },
      outDir,
    );
  });

  afterAll(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  test("asks the API layer prompt when no --api flag was given", () => {
    const restOfPrompts = lastGroupMock.mock.calls[2][0] as Record<string, () => unknown>;
    expect(restOfPrompts.api()).toBe("prompted");
  });

  test("uses the prompted answer and generates Kysely-flavored crud handlers", () => {
    expect(readJson(outDir, "acaraje.config.json")).toEqual({ api: "trpc" });
    const handlers = fs.readFileSync(path.join(outDir, "server", "trpc", "routers", "crud", "models", "User.ts"), "utf-8");
    expect(handlers).toContain('db.selectFrom("User" as any)');
    expect(exists(outDir, "app", "api", "crud")).toBe(false);
  });
});

describe("pure-sql + no docker", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-sql-"));
  let execSync: jest.Mock;

  beforeAll(async () => {
    seedSqlSchema(outDir, SQLITE_SCHEMA_FIXTURE);

    // "/database" is the real prompt's default answer for pure-sql mode — see the equivalent
    // comment in the prisma scenario above for why this must stay unjoined here.
    execSync = await runInit(
      {
        name: "My Cool Panel!",
        orm: "pure-sql",
        prov: "sqlite",
        schemaPath: "/database",
        storage: "gcs",
        docker: false,
        username: "admin",
        password: "password",
      },
      outDir,
    );

    writeLog("init-pure-sql-no-docker", { outDir, files: fs.readdirSync(outDir) }, { output: outDir });
  });

  afterAll(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  test("leaves the pre-existing /database directory (with the user's schema) in place", () => {
    expect(exists(outDir, "database", "schema.sql")).toBe(true);
  });

  test("generates Kysely-flavored CRUD routes under the sanitized project name", () => {
    expect(exists(outDir, "app", "api", "crud", "User", "route.ts")).toBe(true);
    const route = fs.readFileSync(path.join(outDir, "app", "api", "crud", "User", "route.ts"), "utf-8");
    expect(route).toContain('db.selectFrom("User")');
    expect(exists(outDir, "app", "my-cool-panel", "dashboard", "page.tsx")).toBe(true);
  });

  test("records the pure-sql provider and the untouched panel name in acaraje-design.json", () => {
    expect(readJson(outDir, "acaraje-design.json")).toEqual({
      PANEL: { config: { name: "My Cool Panel!", api: "rest", docker: false, whiteboard: false, routes: { protected: [] } } },
      DATABASE: { config: { orm: "pure-sql", provider: "sqlite", schemaPath: "/database" } },
      STORAGE: { enable: true, config: { provider: "gcs" } },
      AUTH: { config: { mode: "env" } },
      FIELDS: { config: { mappings: [] } },
    });
  });

  test("generates config files, but no docker-compose.yml since docker was false", () => {
    expect(exists(outDir, "package.json")).toBe(true);
    expect(exists(outDir, "docker-compose.yml")).toBe(false);
  });

  test("runs npm install but not prisma generate or db push, since orm is pure-sql", () => {
    expect(execSync).toHaveBeenCalledWith("npm install", expect.objectContaining({ cwd: outDir }));
    expect(execSync).not.toHaveBeenCalledWith("npx prisma generate", expect.anything());
    expect(execSync).not.toHaveBeenCalledWith("npx prisma db push", expect.anything());
  });
});

describe("pure-sql + Vercel Blob (basic installation)", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-sql-blob-"));

  beforeAll(async () => {
    seedSqlSchema(outDir, SQLITE_SCHEMA_FIXTURE);
    await runInit(
      {
        name: "Acaraje",
        orm: "pure-sql",
        prov: "sqlite",
        schemaPath: "/database",
        storage: "vercel-blob",
        blobAccess: "public",
        api: "rest",
        docker: false,
        username: "admin",
        password: "password",
      },
      outDir,
    );
  });

  afterAll(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  test("asks for the store's access only when Vercel Blob is the storage", () => {
    const restOfPrompts = lastGroupMock.mock.calls[2][0] as Record<string, (opts: { results: Record<string, unknown> }) => unknown>;
    expect(restOfPrompts.blobAccess({ results: { storage: "vercel-blob" } })).toBe("prompted");
    expect(restOfPrompts.blobAccess({ results: { storage: "minio" } })).toBeUndefined();
  });

  test("records the provider and the chosen access in acaraje-design.json", () => {
    expect(readJson(outDir, "acaraje-design.json").STORAGE).toEqual({ enable: true, config: { provider: "vercel-blob", access: "public" } });
  });

  test("generates the Vercel Blob storage code with the chosen access", () => {
    const config = fs.readFileSync(path.join(outDir, "lib", "storage", "config.ts"), "utf-8");
    expect(config).toContain('VERCEL_BLOB_ACCESS: Storage.BlobAccess = "public"');
    expect(fs.readFileSync(path.join(outDir, "lib", "storage", "info.ts"), "utf-8")).toMatch(/driver: "vercel-blob",\s+access: "public"/);
  });

  test("leaves the read-write token for the developer to fill in .env", () => {
    expect(fs.readFileSync(path.join(outDir, ".env"), "utf-8")).toMatch(/^BLOB_READ_WRITE_TOKEN=$/m);
  });
});

describe("Vercel Blob without an access answer", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-blob-default-"));

  beforeAll(async () => {
    seedSqlSchema(outDir, SQLITE_SCHEMA_FIXTURE);
    await runInit(
      { name: "Acaraje", orm: "pure-sql", prov: "sqlite", schemaPath: "/database", storage: "vercel-blob", api: "rest", docker: false, username: "admin", password: "password" },
      outDir,
    );
  });

  afterAll(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  test("defaults to a private store", () => {
    expect(readJson(outDir, "acaraje-design.json").STORAGE.config).toEqual({ provider: "vercel-blob", access: "private" });
  });
});

// Design-driven installation: the user answers "Yes" to the first question, so init reads
// acaraje-design.json instead of asking the schema/storage/api/docker prompts. Only the admin
// credentials (which never live in that file) are still answered through the prompt mock.
const DESIGN_ANSWERS = { useDesignFile: true, username: "operator", password: "s3cr3t-pass" };

function writeDesign(outDir: string, design: unknown) {
  fs.writeFileSync(path.join(outDir, "acaraje-design.json"), JSON.stringify(design));
}

describe("design-driven installation (pure-sql + trpc from acaraje-design.json)", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-design-"));
  let execSync: jest.Mock;

  beforeAll(async () => {
    seedSqlSchema(outDir, SQLITE_SCHEMA_FIXTURE);
    writeDesign(outDir, {
      PANEL: { config: { name: "Backoffice", api: "trpc" } },
      DATABASE: { config: { orm: "pure-sql", provider: "sqlite" } },
      STORAGE: { enable: true, config: { provider: "gcs" } },
    });
    execSync = await runInit(DESIGN_ANSWERS, outDir);
  });

  afterAll(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  test("asks the install-mode question first", () => {
    const firstPrompt = lastGroupMock.mock.calls[0][0] as Record<string, () => unknown>;
    expect(Object.keys(firstPrompt)).toEqual(["useDesignFile"]);
  });

  test("skips the schema-source prompts and every prompt the file answers", () => {
    // Install mode + init's own prompts; buildSchemaSourcePrompts() never runs.
    expect(lastGroupMock).toHaveBeenCalledTimes(2);
    const restOfPrompts = lastGroupMock.mock.calls[1][0] as Record<string, () => unknown>;
    expect(restOfPrompts.storage()).toBeUndefined();
    expect(restOfPrompts.api()).toBeUndefined();
    expect(restOfPrompts.docker()).toBeUndefined();
    expect(Object.keys(restOfPrompts)).toEqual(expect.arrayContaining(["username", "password"]));
  });

  test("generates the panel the file describes", () => {
    expect(exists(outDir, "app", "backoffice", "dashboard", "page.tsx")).toBe(true);
    expect(exists(outDir, "server", "trpc", "root.ts")).toBe(true);
    const handlers = fs.readFileSync(path.join(outDir, "server", "trpc", "routers", "crud", "models", "User.ts"), "utf-8");
    expect(handlers).toContain('db.selectFrom("User" as any)');
    expect(exists(outDir, "docker-compose.yml")).toBe(false);
    expect(execSync).toHaveBeenCalledWith("npm install", expect.objectContaining({ cwd: outDir }));
    expect(execSync).not.toHaveBeenCalledWith("npx prisma generate", expect.anything());
  });

  test("rewrites acaraje-design.json as the effective design, with defaults filled in", () => {
    expect(readJson(outDir, "acaraje-design.json")).toEqual({
      PANEL: { config: { name: "Backoffice", api: "trpc", docker: false, whiteboard: false, routes: { protected: [] } } },
      DATABASE: { config: { orm: "pure-sql", provider: "sqlite", schemaPath: "/database" } },
      STORAGE: { enable: true, config: { provider: "gcs" } },
      AUTH: { config: { mode: "env" } },
      FIELDS: { config: { mappings: [] } },
    });
  });

  test("still writes the legacy acaraje.config.json read by `acaraje update schema`", () => {
    expect(readJson(outDir, "acaraje.config.json")).toEqual({ api: "trpc" });
  });

  test("takes the credentials from the prompts into .env only", () => {
    const env = fs.readFileSync(path.join(outDir, ".env"), "utf-8");
    expect(env).toContain("operator");
    expect(env).toContain("s3cr3t-pass");
    expect(fs.readFileSync(path.join(outDir, "acaraje-design.json"), "utf-8")).not.toMatch(/operator|s3cr3t-pass/);
  });
});

describe("design-driven installation with the --api flag", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-design-flag-"));

  beforeAll(async () => {
    seedPrismaSchema(outDir, PRISMA_SCHEMA_FIXTURE);
    writeDesign(outDir, { PANEL: { config: { api: "trpc" } }, DATABASE: { config: { orm: "prisma" } } });
    await runInit(DESIGN_ANSWERS, outDir, { api: "rest" });
  });

  afterAll(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  test("lets the flag win over the file and records the flag's value", () => {
    expect(readJson(outDir, "acaraje-design.json").PANEL.config.api).toBe("rest");
    expect(readJson(outDir, "acaraje.config.json")).toEqual({ api: "rest" });
    expect(exists(outDir, "app", "api", "crud", "User", "route.ts")).toBe(true);
    expect(exists(outDir, "server", "trpc")).toBe(false);
  });
});

describe("design-driven installation that cannot proceed", () => {
  let exitSpy: jest.SpyInstance;

  beforeEach(() => {
    // process.exit would end the Jest worker; turn it into a rejection the test can observe.
    exitSpy = jest.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`);
    }) as never);
  });

  afterEach(() => {
    exitSpy.mockRestore();
  });

  function cancelMessage(): string {
    const { cancel } = require("@clack/prompts") as { cancel: jest.Mock };
    expect(cancel).toHaveBeenCalledTimes(1);
    return cancel.mock.calls[0][0];
  }

  test("an invalid file lists every issue, exits 1 and generates nothing", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-design-invalid-"));
    try {
      seedSqlSchema(outDir, SQLITE_SCHEMA_FIXTURE);
      const invalid = JSON.stringify({
        PANEL: { config: { name: "a-very-long-panel-name" } },
        DATABASE: { config: { orm: "pure-sql" } },
      });
      fs.writeFileSync(path.join(outDir, "acaraje-design.json"), invalid);

      await expect(runInit(DESIGN_ANSWERS, outDir)).rejects.toThrow("process.exit(1)");

      const message = cancelMessage();
      expect(message).toContain("Cannot use acaraje-design.json");
      expect(message).toContain("PANEL.config.name: Panel name cannot exceed 15 characters");
      expect(message).toContain("DATABASE.config.provider:");
      expect(lastGroupMock).toHaveBeenCalledTimes(1);
      expect(fs.readdirSync(outDir).sort()).toEqual(["acaraje-design.json", "database"]);
      expect(fs.readFileSync(path.join(outDir, "acaraje-design.json"), "utf-8")).toBe(invalid);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  test("a Better Auth design that doesn't fit the schema lists every issue before asking or generating anything", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-design-better-auth-"));
    try {
      // The sample schema has a User model, but none of Better Auth's other models or fields.
      seedPrismaSchema(outDir, PRISMA_SCHEMA_FIXTURE);
      writeDesign(outDir, {
        DATABASE: { config: { orm: "prisma" } },
        AUTH: { config: { mode: "better-auth", access: { field: "role", allowedValues: ["OWNER"] } } },
      });
      const design = fs.readFileSync(path.join(outDir, "acaraje-design.json"), "utf-8");

      await expect(runInit(DESIGN_ANSWERS, outDir)).rejects.toThrow("process.exit(1)");

      const message = cancelMessage();
      expect(message).toContain("The Better Auth configuration in acaraje-design.json doesn't fit your schema");
      expect(message).toContain('AUTH.config.models.session.model: model "Session" was not found in the schema');
      expect(message).toContain('AUTH.config.models.user.fields.emailVerified: model "User" has no field "emailVerified"');
      expect(message).toContain('AUTH.config.access.allowedValues: "OWNER" is not a value of "User.role"');
      // Only the installation-mode question: the .env admin account doesn't apply to Better Auth.
      expect(lastGroupMock).toHaveBeenCalledTimes(1);
      expect(fs.readdirSync(outDir).sort()).toEqual(["acaraje-design.json", "prisma"]);
      expect(fs.readFileSync(path.join(outDir, "acaraje-design.json"), "utf-8")).toBe(design);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  describe("a Better Auth design whose database isn't ready", () => {
    // A schema that fits Better Auth, with the Prisma and tsx CLIs npm install would provide.
    function betterAuthProject(): string {
      const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-better-auth-db-"));
      fs.mkdirSync(path.join(outDir, "prisma"));
      fs.writeFileSync(path.join(outDir, "prisma", "schema.prisma"), PRISMA_STANDARD);
      writeDesign(outDir, {
        DATABASE: { config: { orm: "prisma" } },
        AUTH: { config: { mode: "better-auth", access: { field: "role", allowedValues: ["ADMIN"] } } },
      });
      installFakePrismaCli(outDir);
      fs.mkdirSync(path.join(outDir, "node_modules", "tsx", "dist"), { recursive: true });
      fs.writeFileSync(path.join(outDir, "node_modules", "tsx", "package.json"), JSON.stringify({ bin: { tsx: "./dist/cli.mjs" } }));
      fs.writeFileSync(path.join(outDir, "node_modules", "tsx", "dist", "cli.mjs"), "");
      return outDir;
    }

    // The auth script's answers to `check` and `create-admin`; every other command succeeds.
    const scriptAnswers =
      (results: { check?: unknown; "create-admin"?: unknown }): SpawnImpl =>
      (_file, args) => {
        const command = (["check", "create-admin"] as const).find((name) => args.includes(name));
        const result = command ? results[command] : undefined;
        return result === undefined ? { status: 0, stdout: "" } : { status: 0, stdout: `${AUTH_SCRIPT_RESULT_MARKER}${JSON.stringify(result)}\n` };
      };
    const checkAnswers = (result: unknown) => scriptAnswers({ check: result });
    const ADMIN_ANSWERS = { useDesignFile: true, email: "root@example.com", password: "correct-horse-battery", confirmation: "correct-horse-battery" };

    // Every file init left in the project, outside node_modules.
    function projectFiles(dir: string): string[] {
      return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        if (entry.name === "node_modules") return [];
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? projectFiles(full) : [full];
      });
    }

    test("Compose is available before the first live Better Auth check", async () => {
      const outDir = betterAuthProject();
      try {
        const design = JSON.parse(fs.readFileSync(path.join(outDir, "acaraje-design.json"), "utf8"));
        writeDesign(outDir, { ...design, PANEL: { config: { docker: true } } });
        let available = false;
        await runInit({ useDesignFile: true, provision: false }, outDir, {}, (file, args, options) => {
          if (args.includes("check")) available = fs.existsSync(path.join(outDir, "docker-compose.yml"));
          return checkAnswers({ ok: true })(file, args, options);
        });
        expect(available).toBe(true);
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    });

    test("skipping provisioning generates Accounts without writing a new administrator", async () => {
      const outDir = betterAuthProject();
      try {
        await runInit({ useDesignFile: true, provision: false }, outDir, {}, checkAnswers({ ok: true }));
        expect(lastSpawnMock.mock.calls.some(([, args]) => args.includes("create-admin"))).toBe(false);
        expect(fs.existsSync(path.join(outDir, "app/acaraje/accounts/page.tsx"))).toBe(true);
        expect(fs.existsSync(path.join(outDir, "app/register/page.tsx"))).toBe(false);
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    });

    test("creates the first administrator through the auth script, passing the password on stdin only", async () => {
      const outDir = betterAuthProject();
      try {
        await runInit(ADMIN_ANSWERS, outDir, {}, scriptAnswers({ check: { ok: true }, "create-admin": { ok: true } }));

        const create = lastSpawnMock.mock.calls.find(([, args]) => (args as string[]).includes("create-admin"));
        expect(create).toBeDefined();
        const [, args, options] = create!;
        expect(JSON.parse((options as { input: string }).input)).toEqual({ email: "root@example.com", password: "correct-horse-battery", access: "ADMIN" });
        expect((args as string[]).join(" ")).not.toContain("correct-horse-battery");
        for (const file of projectFiles(outDir)) {
          expect(fs.readFileSync(file, "utf-8")).not.toContain("correct-horse-battery");
        }
        const { log } = require("@clack/prompts") as { log: { success: jest.Mock } };
        expect(log.success).toHaveBeenCalledWith("Created the first administrator: root@example.com");
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    });

    test("then generates the panel with Better Auth sign-in, without pushing the schema to the database", async () => {
      const outDir = betterAuthProject();
      try {
        await runInit(ADMIN_ANSWERS, outDir, {}, scriptAnswers({ check: { ok: true }, "create-admin": { ok: true } }));

        expect(exists(outDir, "app", "acaraje", "dashboard", "page.tsx")).toBe(true);
        expect(exists(outDir, "app", "api", "auth", "[...all]", "route.ts")).toBe(true);
        expect(exists(outDir, "lib", "auth", "session-token.ts")).toBe(false);
        expect(fs.readFileSync(path.join(outDir, "proxy.ts"), "utf-8")).toContain("getSessionFromHeaders");
        expect(fs.readFileSync(path.join(outDir, ".env"), "utf-8")).not.toContain("ACARAJE_ADMIN");
        expect(readJson(outDir, "acaraje-design.json").AUTH.config).toMatchObject({ mode: "better-auth", access: { field: "role" } });

        const { execSync } = require("child_process") as { execSync: jest.Mock };
        expect(execSync).not.toHaveBeenCalledWith("npx prisma db push", expect.anything());
        const spawned = lastSpawnMock.mock.calls
          .filter(([file]) => file === process.execPath)
          .map(([, args]) => (args as string[]).slice(1).join(" "));
        expect(spawned).toEqual([
          "generate --schema prisma/schema.prisma",
          "scripts/acaraje-auth.ts check",
          "scripts/acaraje-auth.ts create-admin",
          "generate --schema prisma/schema.prisma",
          // Read-only: the catalog read that verifies the schema metadata.
          "scripts/acaraje-catalog.ts inspect",
          // Read-only: lists the installed triggers for lib/parsed-triggers.ts.
          "scripts/acaraje-triggers.ts inspect",
        ]);
        // The stubbed script printed no catalog, so the panel says why its triggers are unavailable.
        expect(readParsedTriggers(outDir)).toEqual({ status: "unavailable", reason: expect.stringContaining("scripts/acaraje-triggers.ts inspect exited") });
        const { outro } = require("@clack/prompts") as { outro: jest.Mock };
        expect(outro).toHaveBeenCalledWith(expect.stringContaining("sign in at /login as root@example.com"));
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    });

    test("says the administrator already exists when the panel fails to generate afterwards", async () => {
      const outDir = betterAuthProject();
      jest.doMock("../src/steps/generate-front-end", () => ({
        generateFrontEnd: () => {
          throw new Error("disk full");
        },
      }));
      try {
        const answers = scriptAnswers({ check: { ok: true }, "create-admin": { ok: true } });
        await expect(runInit(ADMIN_ANSWERS, outDir, {}, answers)).rejects.toThrow("process.exit(1)");

        const message = cancelMessage();
        expect(message).toContain("Generating the panel failed");
        expect(message).toContain("disk full");
        expect(message).toContain("The first administrator (root@example.com) was already created");
      } finally {
        jest.dontMock("../src/steps/generate-front-end");
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    });

    test("stops before generating the panel when the email already belongs to an account", async () => {
      const outDir = betterAuthProject();
      try {
        const answers = scriptAnswers({ check: { ok: true }, "create-admin": { ok: false, conflicts: ['email "root@example.com"'] } });
        await expect(runInit(ADMIN_ANSWERS, outDir, {}, answers)).rejects.toThrow("process.exit(1)");

        const message = cancelMessage();
        expect(message).toContain('The email "root@example.com" already belongs to an account.');
        expect(message).toContain("left untouched");
        expect(exists(outDir, "app")).toBe(false);
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    });

    test("stops before generating the panel when the administrator can't be created", async () => {
      const outDir = betterAuthProject();
      try {
        const answers = scriptAnswers({ check: { ok: true }, "create-admin": { ok: false, error: "UNIQUE constraint failed: User.email" } });
        await expect(runInit(ADMIN_ANSWERS, outDir, {}, answers)).rejects.toThrow("process.exit(1)");

        const message = cancelMessage();
        expect(message).toContain("Could not create the first administrator");
        expect(message).toContain("UNIQUE constraint failed: User.email");
        expect(exists(outDir, "app")).toBe(false);
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    });

    test("lists the missing tables and columns, and stops before generating the panel", async () => {
      const outDir = betterAuthProject();
      try {
        const missing = ['Table "Session" is missing.', 'Table "User" is missing column "role".'];
        await expect(runInit(DESIGN_ANSWERS, outDir, {}, checkAnswers({ ok: false, problems: missing }))).rejects.toThrow("process.exit(1)");

        const message = cancelMessage();
        expect(message).toContain("The database isn't ready for Better Auth");
        expect(message).toContain('  - Table "Session" is missing.');
        expect(message).toContain('  - Table "User" is missing column "role".');
        expect(message).toContain("nothing was changed in the database");

        // The foundation was installed and the client generated for the design's schema...
        const { execSync } = require("child_process") as { execSync: jest.Mock };
        expect(execSync).toHaveBeenCalledWith("npm install", expect.anything());
        expect(execSync).not.toHaveBeenCalledWith("npx prisma db push", expect.anything());
        // Node runs both CLIs; other spawnSync calls come from libraries probing the system.
        const spawned = lastSpawnMock.mock.calls
          .filter(([file]) => file === process.execPath)
          .map(([, args]) => (args as string[]).slice(1).join(" "));
        expect(spawned).toEqual(["generate --schema prisma/schema.prisma", "scripts/acaraje-auth.ts check"]);
        expect(exists(outDir, "lib", "auth", "better-auth.ts")).toBe(true);
        // ...but no panel was generated.
        expect(exists(outDir, "app")).toBe(false);
        expect(exists(outDir, "components")).toBe(false);
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    });

    test("explains how to fix an unreachable database", async () => {
      const outDir = betterAuthProject();
      try {
        const answers = checkAnswers({ ok: false, error: "connect ECONNREFUSED 127.0.0.1:5433" });
        await expect(runInit(DESIGN_ANSWERS, outDir, {}, answers)).rejects.toThrow("process.exit(1)");

        const message = cancelMessage();
        expect(message).toContain("Could not check the database for Better Auth");
        expect(message).toContain("connect ECONNREFUSED 127.0.0.1:5433");
        expect(exists(outDir, "app")).toBe(false);
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    });
  });

  test("a missing file says where it was expected, exits 1 and generates nothing", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-design-missing-"));
    try {
      seedPrismaSchema(outDir, PRISMA_SCHEMA_FIXTURE);

      await expect(runInit(DESIGN_ANSWERS, outDir)).rejects.toThrow("process.exit(1)");

      expect(cancelMessage()).toContain("acaraje-design.json was not found at");
      expect(fs.readdirSync(outDir)).toEqual(["prisma"]);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  test("canceling the install-mode question cancels setup", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-cancel-"));
    try {
      seedPrismaSchema(outDir, PRISMA_SCHEMA_FIXTURE);
      await runInit(
        { name: "Acaraje", orm: "prisma", schemaPath: "/prisma", storage: "minio", docker: false, username: "admin", password: "password" },
        outDir,
      );

      const { onCancel } = lastGroupMock.mock.calls[0][1] as { onCancel: () => void };
      expect(() => onCancel()).toThrow("process.exit(1)");
      expect(cancelMessage()).toBe("Setup canceled");
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});

test("resolveDbProvider rejects a schema.prisma datasource provider this CLI doesn't support", async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-init-badprovider-"));
  const schemaFilePath = seedPrismaSchema(outDir, PRISMA_SCHEMA_FIXTURE);
  fs.writeFileSync(
    schemaFilePath,
    fs.readFileSync(schemaFilePath, "utf-8").replace('provider = "postgresql"', 'provider = "mongodb"'),
  );

  try {
    await expect(
      runInit(
        {
          name: "Acaraje",
          orm: "prisma",
          prov: undefined,
          schemaPath: "/prisma",
          storage: "minio",
          docker: true,
          username: "admin",
          password: "password",
        },
        outDir,
      ),
    ).rejects.toThrow(/Unsupported datasource provider "mongodb"/);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
