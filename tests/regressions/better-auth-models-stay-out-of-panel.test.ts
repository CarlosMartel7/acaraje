import fs from "fs";
import path from "path";

import { AUTH_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-auth";
import { AUTH_MODELS, SCHEMA, cleanupBetterAuthProjects, initProject } from "../helpers/better-auth-project";
import { read, snapshot } from "../helpers/generated-project";
import { runCommand } from "../helpers/run-command";

// Regression (PR #17 audit, finding 1): a Better Auth panel generated generic record screens, APIs
// and seeding for the authentication models too, so administrators could browse and edit session
// tokens and password hashes like business data. The four mapped models (with custom names here)
// must stay out of the generic panel, at init and through update-schema, for REST and tRPC.

// init runs npm install, prisma generate and scripts/acaraje-auth.ts; the auth script answers that
// the database is ready and that the first administrator was created.
jest.mock("child_process", () => ({
  execSync: jest.fn(),
  spawnSync: jest.fn((_file: string, args: string[] = []) => ({
    status: 0,
    stdout: args.includes("check") || args.includes("create-admin") ? `${AUTH_SCRIPT_RESULT_MARKER}{"ok":true}\n` : "",
    stderr: "",
  })),
}));

afterAll(cleanupBetterAuthProjects);

// Every place the generic panel names a model: routes, tRPC handlers, page folders, the parsed
// schema the pages, relation lookups, stats and seeder read.
function expectNoAuthModels(dir: string, api: "rest" | "trpc"): void {
  const parsed = read(dir, "lib", "parsed-schema.ts");
  for (const model of AUTH_MODELS) {
    expect(fs.existsSync(path.join(dir, "app", "api", "crud", model))).toBe(false);
    expect(fs.existsSync(path.join(dir, "server", "trpc", "routers", "crud", "models", `${model}.ts`))).toBe(false);
    expect(parsed).not.toContain(`"${model}"`);
  }
  if (api === "trpc") {
    expect(read(dir, "server", "trpc", "routers", "crud", "index.ts")).not.toMatch(new RegExp(AUTH_MODELS.join("|")));
  }
  // Product stays, without a lookup into the user model: ownerId is a plain field.
  const product = api === "rest" ? path.join("app", "api", "crud", "Product", "route.ts") : path.join("server", "trpc", "routers", "crud", "models", "Product.ts");
  expect(fs.existsSync(path.join(dir, product))).toBe(true);
  expect(parsed).toContain('"ownerId"');
}

describe.each(["rest", "trpc"] as const)("a Better Auth panel (%s) with custom auth model names", (api) => {
  test("init leaves the authentication models out of the generic panel", async () => {
    const dir = await initProject(api);

    expectNoAuthModels(dir, api);
    // The dedicated Better Auth sign-in is still there.
    expect(fs.existsSync(path.join(dir, "app", "api", "auth", "[...all]", "route.ts"))).toBe(true);
    expect(read(dir, "lib", "auth", "better-auth.ts")).toContain('modelName: "member"');
  });

  test("update-schema keeps them out, and changes nothing on a re-run", async () => {
    const dir = await initProject(api);
    fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), SCHEMA.replace("  name    String\n  ownerId", "  name    String\n  price   Int?\n  ownerId"));
    fs.writeFileSync(path.join(dir, "dry-run.txt"), "");

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([]);
    expectNoAuthModels(dir, api);
    expect(read(dir, "lib", "parsed-schema.ts")).toContain('"price"');
    const after = snapshot(dir);
    expect((await runCommand("update-schema", dir)).exitCodes).toEqual([]);
    expect(snapshot(dir)).toEqual(after);
  });

  test("update-schema stops before changing anything when a mapped model no longer exists", async () => {
    const dir = await initProject(api);
    fs.writeFileSync(path.join(dir, "prisma", "schema.prisma"), SCHEMA.replace(/LoginSession/g, "UserSession"));
    fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
    const before = snapshot(dir);

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([1]);
    expect(run.output.join("\n")).toContain('AUTH.config.models.session.model: model "LoginSession" was not found in the schema');
    expect(snapshot(dir)).toEqual(before);
  });
});
