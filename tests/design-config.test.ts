import fs from "fs";
import os from "os";
import path from "path";

import {
  DESIGN_FILE,
  readDesignConfig,
  validateDesignConfig,
  writeDesignConfig,
} from "../src/shared/design-config";

const tmpDirs: string[] = [];
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-design-"));
  tmpDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function issuesOf(raw: unknown): string[] {
  const result = validateDesignConfig(raw);
  if (result.ok) throw new Error(`expected ${JSON.stringify(raw)} to be rejected`);
  return result.issues;
}

// The two examples documented in the README.
const BASIC = { DATABASE: { config: { orm: "prisma" } } };
const ADVANCED = {
  PANEL: { config: { name: "Backoffice", api: "trpc", docker: true, routes: { protected: ["Product"] } } },
  DATABASE: { config: { orm: "pure-sql", provider: "postgresql", schemaPath: "/db" } },
  STORAGE: { enable: true, config: { provider: "gcs" } },
};

describe("validateDesignConfig", () => {
  test("fills every omitted setting of the basic README example with its default", () => {
    expect(validateDesignConfig(BASIC)).toEqual({
      ok: true,
      config: {
        PANEL: { config: { name: "Acaraje", api: "rest", docker: false, whiteboard: false, routes: { protected: [] } } },
        DATABASE: { config: { orm: "prisma", schemaPath: "/prisma" } },
        STORAGE: { enable: true, config: { provider: "minio" } },
        AUTH: { config: { mode: "env" } },
        FIELDS: { config: { mappings: [] } },
      },
    });
  });

  test("keeps every value of the advanced README example", () => {
    expect(validateDesignConfig(ADVANCED)).toEqual({
      ok: true,
      config: {
        ...ADVANCED,
        PANEL: { config: { ...ADVANCED.PANEL.config, whiteboard: false } },
        AUTH: { config: { mode: "env" } },
        FIELDS: { config: { mappings: [] } },
      },
    });
  });

  test("defaults the schema folder per ORM", () => {
    const result = validateDesignConfig({
      DATABASE: { config: { orm: "pure-sql", provider: "sqlite" } },
    });
    expect(result.ok && result.config.DATABASE.config.schemaPath).toBe("/database");
  });

  test("trims the panel name, like the prompt does", () => {
    const result = validateDesignConfig({ ...BASIC, PANEL: { config: { name: "  Shop  " } } });
    expect(result.ok && result.config.PANEL.config.name).toBe("Shop");
  });

  test("requires the DATABASE section", () => {
    expect(issuesOf({})).toEqual([expect.stringMatching(/^DATABASE: /)]);
  });

  test("requires a provider in pure-sql mode", () => {
    expect(issuesOf({ DATABASE: { config: { orm: "pure-sql" } } })).toEqual([
      expect.stringMatching(/^DATABASE\.config\.provider: /),
    ]);
  });

  test("rejects a provider in prisma mode, since Prisma reads it from the schema", () => {
    expect(issuesOf({ DATABASE: { config: { orm: "prisma", provider: "mysql" } } })).toEqual([
      'DATABASE.config: Unrecognized key: "provider"',
    ]);
  });

  test("rejects an unsupported ORM, API layer, provider and storage", () => {
    expect(issuesOf({ DATABASE: { config: { orm: "drizzle" } } })).toHaveLength(1);
    expect(issuesOf({ ...BASIC, PANEL: { config: { api: "graphql" } } })).toEqual([
      expect.stringMatching(/^PANEL\.config\.api: /),
    ]);
    expect(issuesOf({ DATABASE: { config: { orm: "pure-sql", provider: "oracle" } } })).toEqual([
      expect.stringMatching(/^DATABASE\.config\.provider: /),
    ]);
    expect(issuesOf({ ...BASIC, STORAGE: { enable: true, config: { provider: "s3" } } })).toEqual([
      expect.stringMatching(/^STORAGE\.config\.provider: /),
    ]);
  });

  test("is strict: unknown sections and unknown keys are errors, not ignored", () => {
    expect(issuesOf({ ...BASIC, AUDIT: { enable: true } })).toEqual(['(root): Unrecognized key: "AUDIT"']);
    expect(issuesOf({ ...BASIC, PANEL: { config: { nmae: "Typo" } } })).toEqual([
      'PANEL.config: Unrecognized key: "nmae"',
    ]);
    expect(issuesOf({ ...BASIC, PANEL: { enable: true } })).toEqual(['PANEL: Unrecognized key: "enable"']);
  });

  test("rejects secrets anywhere in the file and points to .env", () => {
    expect(issuesOf({ ...BASIC, PANEL: { config: { password: "hunter2" } } })).toEqual([
      "PANEL.config.password: secrets must not be stored in acaraje-design.json; keep them in .env",
    ]);
    expect(
      issuesOf({ ...BASIC, STORAGE: { enable: true, config: { provider: "gcs", apiKey: "k" } } }),
    ).toEqual([expect.stringMatching(/^STORAGE\.config\.apiKey: secrets must not be stored/)]);
  });

  test("lists protected routes by route identifier, rejecting paths, blanks and repeats", () => {
    const result = validateDesignConfig({ ...BASIC, PANEL: { config: { routes: { protected: [" Product ", "Order/[id]"] } } } });
    expect(result.ok && result.config.PANEL.config.routes.protected).toEqual(["Product", "Order/[id]"]);

    expect(issuesOf({ ...BASIC, PANEL: { config: { routes: { protected: ["/app/api/crud/Product"] } } } })).toEqual([
      expect.stringMatching(/^PANEL\.config\.routes\.protected\.0: Use a route identifier/),
    ]);
    expect(issuesOf({ ...BASIC, PANEL: { config: { routes: { protected: [" "] } } } })).toEqual([
      "PANEL.config.routes.protected.0: Route identifier cannot be empty",
    ]);
    expect(issuesOf({ ...BASIC, PANEL: { config: { routes: { protected: ["User", "User"] } } } })).toEqual([
      "PANEL.config.routes.protected: Protected routes must not repeat",
    ]);
  });

  test("makes a Vercel Blob store private unless public access is chosen explicitly", () => {
    const privateStore = validateDesignConfig({ ...BASIC, STORAGE: { config: { provider: "vercel-blob" } } });
    expect(privateStore.ok && privateStore.config.STORAGE.config).toEqual({ provider: "vercel-blob", access: "private" });

    const publicStore = validateDesignConfig({ ...BASIC, STORAGE: { config: { provider: "vercel-blob", access: "public" } } });
    expect(publicStore.ok && publicStore.config.STORAGE.config).toEqual({ provider: "vercel-blob", access: "public" });
  });

  test("rejects an unknown access mode, and access on providers other than Vercel Blob", () => {
    expect(issuesOf({ ...BASIC, STORAGE: { config: { provider: "vercel-blob", access: "shared" } } })).toEqual([
      expect.stringMatching(/^STORAGE\.config\.access: /),
    ]);
    expect(issuesOf({ ...BASIC, STORAGE: { config: { provider: "gcs", access: "public" } } })).toEqual([
      'STORAGE.config.access: only applies to the "vercel-blob" provider',
    ]);
  });

  test("keeps storage enabled, since every panel currently ships it", () => {
    expect(issuesOf({ ...BASIC, STORAGE: { enable: false } })).toEqual([
      "STORAGE.enable: must be true: every generated panel currently includes storage",
    ]);
  });

  test("applies the prompts' panel name and schema folder rules, reporting every issue at once", () => {
    expect(
      issuesOf({
        PANEL: { config: { name: "a-very-long-panel-name" } },
        DATABASE: { config: { orm: "prisma", schemaPath: "prisma" } },
      }),
    ).toEqual([
      "PANEL.config.name: Panel name cannot exceed 15 characters",
      "DATABASE.config.schemaPath: Schema folder should start with '/'",
    ]);
    expect(issuesOf({ ...BASIC, PANEL: { config: { name: "   " } } })).toEqual([
      "PANEL.config.name: Panel name cannot be empty",
    ]);
  });
});

describe("validateDesignConfig: AUTH", () => {
  const ACCESS = { field: "role", allowedValues: ["admin"] };
  const betterAuth = (config: Record<string, unknown> = {}) => ({
    ...BASIC,
    AUTH: { config: { mode: "better-auth", access: ACCESS, ...config } },
  });

  test("keeps the environment-based sign-in when AUTH is left out", () => {
    const result = validateDesignConfig(BASIC);
    expect(result.ok && result.config.AUTH).toEqual({ config: { mode: "env" } });
  });

  test("fills Better Auth's standard names, email sign-in and scrypt for everything left out", () => {
    const result = validateDesignConfig(betterAuth());
    if (!result.ok) throw new Error(result.issues.join("\n"));
    const auth = result.config.AUTH.config;
    if (auth.mode !== "better-auth") throw new Error("expected better-auth");
    expect(auth.signIn).toEqual({ identifiers: ["email"] });
    expect(auth.hashing).toEqual({ algorithm: "scrypt" });
    expect(auth.access).toEqual(ACCESS);
    expect(auth.models.user).toMatchObject({ model: "User", fields: { email: "email", displayUsername: "displayUsername" } });
    expect(auth.models.session.fields).toMatchObject({ token: "token", userId: "userId" });
    expect(auth.models.account).toMatchObject({ model: "Account", fields: { password: "password", providerId: "providerId" } });
    expect(auth.models.verification.model).toBe("Verification");
  });

  test("keeps edited mappings, identifiers and a disabled display username", () => {
    const result = validateDesignConfig(
      betterAuth({
        signIn: { identifiers: ["username", "email"] },
        models: {
          user: { model: "Member", fields: { email: "mail", username: "login", displayUsername: null } },
          account: { model: "Credential", fields: { password: "passwordHash" } },
        },
      }),
    );
    if (!result.ok || result.config.AUTH.config.mode !== "better-auth") throw new Error("expected a Better Auth design");
    const auth = result.config.AUTH.config;
    expect(auth.signIn.identifiers).toEqual(["username", "email"]);
    expect(auth.models.user).toMatchObject({ model: "Member", fields: { email: "mail", username: "login", displayUsername: null, name: "name" } });
    expect(auth.models.account).toMatchObject({ model: "Credential", fields: { password: "passwordHash", userId: "userId" } });
  });

  test("requires an access rule, so a Better Auth panel never opens to every account", () => {
    expect(issuesOf({ ...BASIC, AUTH: { config: { mode: "better-auth" } } })).toEqual([
      "AUTH.config.access: is required: set the field and the values that grant panel access",
    ]);
  });

  test("reports invalid identifiers, hash algorithms, access rules and mappings together", () => {
    expect(
      issuesOf(
        betterAuth({
          signIn: { identifiers: ["email", "phone", "email"] },
          hashing: { algorithm: "md5" },
          access: { field: " ", allowedValues: [] },
          models: { user: { fields: { email: "" } }, session: { fields: { nickname: "x" } } },
        }),
      ),
    ).toEqual([
      expect.stringMatching(/^AUTH\.config\.signIn\.identifiers\.1: /),
      "AUTH.config.models.user.fields.email: Field name cannot be empty",
      'AUTH.config.models.session.fields: Unrecognized key: "nickname"',
      "AUTH.config.hashing.algorithm: unsupported password hash algorithm; supported: scrypt",
      "AUTH.config.access.field: Access field cannot be empty",
      "AUTH.config.access.allowedValues: List at least one allowed value",
    ]);
    expect(issuesOf(betterAuth({ signIn: { identifiers: [] }, access: { field: "role", allowedValues: ["admin", "admin"] } }))).toEqual([
      "AUTH.config.signIn.identifiers: List at least one sign-in identifier",
      "AUTH.config.access.allowedValues: Allowed values must not repeat",
    ]);
  });

  test("rejects an unknown sign-in mode", () => {
    expect(issuesOf({ ...BASIC, AUTH: { config: { mode: "oauth" } } })).toEqual([expect.stringMatching(/^AUTH\.config\.mode: /)]);
  });

  test("accepts field mappings named after secrets, but still rejects a secret anywhere else in AUTH", () => {
    expect(validateDesignConfig(betterAuth({ models: { session: { fields: { token: "sessionToken" } } } })).ok).toBe(true);
    expect(issuesOf(betterAuth({ password: "hunter2" }))).toEqual([
      `AUTH.config.password: secrets must not be stored in ${DESIGN_FILE}; keep them in .env`,
    ]);
    expect(issuesOf(betterAuth({ models: { user: { password: "x" } } }))).toEqual([
      `AUTH.config.models.user.password: secrets must not be stored in ${DESIGN_FILE}; keep them in .env`,
    ]);
  });
});

describe("readDesignConfig / writeDesignConfig", () => {
  test("reports a missing file with the path it looked at", () => {
    const dir = tmp();
    expect(readDesignConfig(dir)).toEqual({
      ok: false,
      issues: [`${DESIGN_FILE} was not found at ${path.join(dir, DESIGN_FILE)}`],
    });
  });

  test("reports invalid JSON", () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, DESIGN_FILE), "{not json");
    const result = readDesignConfig(dir);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.issues).toEqual([expect.stringMatching(/^acaraje-design\.json is not valid JSON: /)]);
  });

  test("validates what it reads", () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, DESIGN_FILE), JSON.stringify({ DATABASE: { config: { orm: "pure-sql" } } }));
    expect(readDesignConfig(dir).ok).toBe(false);
  });

  test("round-trips the effective design it wrote", () => {
    const dir = tmp();
    const result = validateDesignConfig(ADVANCED);
    if (!result.ok) throw new Error("advanced example should be valid");

    writeDesignConfig(result.config, dir);

    expect(readDesignConfig(dir)).toEqual({ ok: true, config: result.config });
    expect(fs.readFileSync(path.join(dir, DESIGN_FILE), "utf-8")).toMatch(/\n$/);
  });
});
