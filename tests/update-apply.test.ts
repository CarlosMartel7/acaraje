import fs from "fs";
import path from "path";

import { loadUpdateConfig } from "../src/update/config";
import { buildUpdatePlan } from "../src/update/plan";
import { STAGING_DIR, cleanupStaging, newStagingDir, stageGeneratedState, verifyStaging } from "../src/update/apply";
import { cleanupProjects, exists, generatedProject, read, sampleSchema, snapshot, writeSchema } from "./helpers/generated-project";
import { runCommand } from "./helpers/run-command";
import { writeParsedTriggersFile } from "../src/triggers/parsed-triggers";
import { auditPanel } from "./helpers/audit-panel";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

// Same delegating child_process mock as tests/migration.test.ts: the command reloads its modules,
// so the mock forwards to module-level functions. Every project command answers 0: the read-only
// `prisma migrate diff` check (the database already matches) and `prisma generate`.
// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
// eslint-disable-next-line no-var
var mockExecSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  execSync: (...args: unknown[]) => mockExecSync?.(...args),
  spawnSync: (...args: unknown[]) => (mockSpawnSync ? mockSpawnSync(...args) : { status: 0, stdout: "", stderr: "" }),
}));
mockSpawnSync = jest.fn(() => ({ status: 0, stdout: "", stderr: "" }));
mockExecSync = jest.fn();
const spawnSync = mockSpawnSync;
// The Prisma CLI arguments of every `prisma generate` run so far.
const generateRuns = () =>
  spawnSync.mock.calls.filter(([, args, options]) => options?.cwd && args?.[1] === "generate").map(([, args]) => args.slice(1));

afterAll(cleanupProjects);
beforeEach(() => spawnSync.mockClear());

const SHOP = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model products {
  id    String @id @default(uuid())
  name  String
  price Int
}

model orders {
  id    String @id @default(uuid())
  total Int
}

model reviews {
  id     String @id @default(uuid())
  rating Int
}
`;

// orders changes, reviews disappears, manufacturers appears.
const NEXT_SHOP = SHOP.replace("total Int", "total Int\n  note  String?")
  .replace(/model reviews \{[\s\S]*?\}\n/, "")
  .concat("\nmodel manufacturers {\n  id      String @id @default(uuid())\n  country String\n}\n");

function project(options: { api?: "rest" | "trpc"; protectedRoutes?: string[]; dryRunReport?: string } = {}) {
  const dir = generatedProject({ orm: "prisma", schema: SHOP, api: options.api, protectedRoutes: options.protectedRoutes });
  writeSchema(dir, "prisma", NEXT_SHOP);
  if (options.dryRunReport !== undefined) fs.writeFileSync(path.join(dir, "dry-run.txt"), options.dryRunReport);
  return dir;
}

describe("a successful update", () => {
  const dir = project({ dryRunReport: "the developer's reviewed report\n" });
  fs.writeFileSync(path.join(dir, "old-dry-run.txt"), "an older report\n");
  let run: Awaited<ReturnType<typeof runCommand>>;
  let commandsRun: unknown[][] = [];

  beforeAll(async () => {
    run = await runCommand("update-schema", dir);
    commandsRun = generateRuns();
  });

  test("finishes without asking anything when a dry run was reviewed and the database already matches", () => {
    expect(run.exitCodes).toEqual([]);
    expect(run.questions).toEqual([]);
  });

  test("generates new routes, regenerates changed ones and removes unprotected ones that left the schema", () => {
    expect(exists(dir, "app", "api", "crud", "manufacturers", "[id]", "route.ts")).toBe(true);
    expect(exists(dir, "app", "api", "crud", "reviews")).toBe(false);
    expect(exists(dir, "query", "reviews")).toBe(false);
    expect(exists(dir, "query", "manufacturers")).toBe(true);
  });

  test("refreshes lib/parsed-schema.ts to the accepted schema and regenerates the Prisma client", () => {
    const parsed = read(dir, "lib", "parsed-schema.ts");
    expect(parsed).toContain("manufacturers");
    expect(parsed).toContain('"note"');
    expect(parsed).not.toContain('"reviews"');
    expect(commandsRun).toEqual([["generate", "--schema", "prisma/schema.prisma"]]);
  });

  test("archives dry-run.txt as old-dry-run.txt, replacing the previous archive, and cleans up staging", () => {
    expect(exists(dir, "dry-run.txt")).toBe(false);
    expect(read(dir, "old-dry-run.txt")).toBe("the developer's reviewed report\n");
    expect(exists(dir, STAGING_DIR)).toBe(false);
  });

  test("is a no-op when run again", async () => {
    const before = snapshot(dir);

    const again = await runCommand("update-schema", dir);

    expect(again.exitCodes).toEqual([]);
    expect(again.questions).toEqual([]);
    expect(again.output.join("\n")).toContain("The panel already matches the schema. Nothing changed.");
    expect(snapshot(dir)).toEqual(before);
  });
});

describe("the dry-run recommendation", () => {
  test("asks before proceeding without dry-run.txt, and declining changes nothing", async () => {
    const dir = project();
    const before = snapshot(dir);

    const run = await runCommand("update-schema", dir, { confirms: [false] });

    expect(run.exitCodes).toEqual([]);
    expect(run.questions).toEqual([
      "No dry-run.txt was found. We recommend running `npx acaraje update-schema --dry-run` first.\nProceed without a dry run?",
    ]);
    expect(snapshot(dir)).toEqual(before);
    expect(exists(dir, STAGING_DIR)).toBe(false);
  });

  test("proceeding without a dry run updates the panel and has nothing to archive", async () => {
    const dir = project();

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([]);
    expect(exists(dir, "app", "api", "crud", "manufacturers", "route.ts")).toBe(true);
    expect(exists(dir, "old-dry-run.txt")).toBe(false);
  });

  test("never reads dry-run.txt: a stale report doesn't change what is applied", async () => {
    const dir = project({ dryRunReport: "Routes to remove\n- products\n- orders\n" });

    await runCommand("update-schema", dir);

    expect(exists(dir, "app", "api", "crud", "products", "route.ts")).toBe(true);
    expect(exists(dir, "app", "api", "crud", "orders", "route.ts")).toBe(true);
    expect(read(dir, "old-dry-run.txt")).toBe("Routes to remove\n- products\n- orders\n");
  });

  test("prints the affected routes before proceeding", async () => {
    const dir = project({ dryRunReport: "" });

    const run = await runCommand("update-schema", dir);

    expect(run.prompts.note).toHaveBeenCalledWith(expect.stringContaining("Create: manufacturers\nUpdate: orders\nRemove: reviews"), "Update");
  });
});

describe("protected routes during an update", () => {
  test("are left byte-for-byte untouched, while unprotected routes of the same model are regenerated", async () => {
    const dir = project({ protectedRoutes: ["reviews", "orders/[id]"], dryRunReport: "" });
    const protectedFiles = ["app/api/crud/reviews/route.ts", "app/api/crud/orders/[id]/route.ts"];
    for (const file of protectedFiles) fs.appendFileSync(path.join(dir, file), "// customized by the developer\n");
    const before = snapshot(dir);

    const run = await runCommand("update-schema", dir);

    expect(run.exitCodes).toEqual([]);
    const after = snapshot(dir);
    for (const file of protectedFiles) expect(after[file]).toBe(before[file]);
    expect(after["app/api/crud/reviews/[id]/route.ts"]).toBe(before["app/api/crud/reviews/[id]/route.ts"]);
    expect(after["lib/parsed-schema.ts"]).not.toBe(before["lib/parsed-schema.ts"]);
  });

  test("tRPC: a removed model's protected handler stays and stays wired; an unprotected one goes", async () => {
    const dir = generatedProject({ orm: "prisma", schema: SHOP, api: "trpc", protectedRoutes: ["reviews"] });
    writeSchema(dir, "prisma", NEXT_SHOP.replace(/model orders \{[\s\S]*?\}\n/, ""));
    fs.writeFileSync(path.join(dir, "dry-run.txt"), "");

    await runCommand("update-schema", dir);

    const router = read(dir, "server", "trpc", "routers", "crud", "index.ts");
    expect(exists(dir, "server", "trpc", "routers", "crud", "models", "reviews.ts")).toBe(true);
    expect(router).toContain('from "./models/reviews"');
    expect(exists(dir, "server", "trpc", "routers", "crud", "models", "orders.ts")).toBe(false);
    expect(router).not.toContain('from "./models/orders"');
    expect(router).toContain('from "./models/manufacturers"');
  });

  test("files the developer added to a removed route's folder are kept, with their folder", async () => {
    const dir = project({ dryRunReport: "" });
    fs.writeFileSync(path.join(dir, "app", "api", "crud", "reviews", "notes.md"), "keep me\n");

    await runCommand("update-schema", dir);

    expect(read(dir, "app", "api", "crud", "reviews", "notes.md")).toBe("keep me\n");
    expect(exists(dir, "app", "api", "crud", "reviews", "route.ts")).toBe(false);
  });
});

describe("failures", () => {
  test("a failure while applying rolls every change back and is never reported as success", async () => {
    const dir = project({ dryRunReport: "" });
    // A folder where a new route file must go makes the write fail half-way through.
    fs.mkdirSync(path.join(dir, "app", "api", "crud", "manufacturers", "route.ts"), { recursive: true });
    const before = snapshot(dir);

    const run = await runCommand("update-schema", dir);

    expect(run.exitCodes).toEqual([1]);
    expect(run.output.join("\n")).toContain("every change was undone");
    expect(run.prompts.outro).not.toHaveBeenCalledWith("Schema updated.");
    expect(snapshot(dir)).toEqual(before);
    expect(exists(dir, STAGING_DIR)).toBe(false);
    expect(generateRuns()).toEqual([]);
  });

  test("staged output is verified before it can reach the panel", () => {
    const dir = project();
    const config = loadUpdateConfig(dir);
    if (!config.ok) throw new Error(config.message);
    const plan = buildUpdatePlan(config.config, dir);
    if (!plan.ok) throw new Error(plan.message);

    const staging = stageGeneratedState(config.config, plan.plan, newStagingDir(dir), dir);
    expect(verifyStaging(staging, plan.plan)).toEqual([]);

    staging.files.delete("app/api/crud/manufacturers/route.ts");
    expect(verifyStaging(staging, plan.plan)).toEqual(["app/api/crud/manufacturers/route.ts was not generated"]);
    cleanupStaging(staging);
    expect(exists(dir, STAGING_DIR)).toBe(false);
  });

  test("a project without a generated schema state is refused, untouched", async () => {
    const dir = project({ dryRunReport: "" });
    fs.rmSync(path.join(dir, "lib", "parsed-schema.ts"));
    const before = snapshot(dir);

    const run = await runCommand("update-schema", dir);

    expect(run.exitCodes).toEqual([1]);
    expect(run.output.join("\n")).toContain("lib/parsed-schema.ts was not found");
    expect(snapshot(dir)).toEqual(before);
  });
});

test("raw SQL projects update the same way", async () => {
  const dir = generatedProject({ orm: "pure-sql" });
  writeSchema(dir, "pure-sql", sampleSchema("pure-sql").replace(/CREATE TABLE "Review" \([\s\S]*?\);\n?/, ""));
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");

  // Raw SQL can't be checked, so the developer confirms the migration was applied.
  const run = await runCommand("update-schema", dir, { confirms: [true] });

  expect(run.exitCodes).toEqual([]);
  expect(exists(dir, "app", "api", "crud", "Review")).toBe(false);
  expect(read(dir, "lib", "parsed-schema.ts")).not.toContain('"name": "Review"');
  expect(generateRuns()).toEqual([]);
});

test("updating a tRPC panel keeps Undo reachable through its customized pre-upgrade root", async () => {
  const dir = generatedProject({ orm: "pure-sql", api: "trpc" });
  // The base mounted Undo under CRUD. A customized root has no separate undo router.
  const root = 'import { router } from "./init";\nimport { crudRouter } from "./routers/crud";\nexport const appRouter = router({ crud: crudRouter });\n';
  fs.writeFileSync(path.join(dir, "server", "trpc", "root.ts"), root);
  fs.rmSync(path.join(dir, "server", "trpc", "routers", "undo.ts"));
  fs.writeFileSync(path.join(dir, "server", "trpc", "routers", "crud", "index.ts"), `
import { z } from "zod";
import { protectedProcedure, router } from "@/server/trpc/init";
import { panelAuditContext } from "@/lib/audit/actor";
import { redeemPanelUndo } from "@/lib/crud/undo-redeem";
export const crudRouter = router({
  redeemUndo: protectedProcedure.input(z.object({ id: z.string() })).mutation(async ({ input }) =>
    redeemPanelUndo(input.id, (await panelAuditContext("Undo")).actor)),
});
`);
  writeSchema(dir, "pure-sql", sampleSchema("pure-sql").replace(/CREATE TABLE "Review" \([\s\S]*?\);\n?/, ""));
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");

  expect((await runCommand("update-schema", dir, { confirms: [true] })).exitCodes).toEqual([]);
  expect(read(dir, "server/trpc/root.ts")).toBe(root);
  const { db, close } = createSqliteKysely(read(dir, "database/schema.sql"));
  try {
    const panel = auditPanel({
      dir, api: "trpc", model: "Category", client: { "@/lib/db": { db } },
      readRow: (id) => db.selectFrom("Category").selectAll().where("id", "=", id).executeTakeFirstOrThrow(),
    });
    const created = await panel.createWithUndo({ name: "Lighting" });
    expect(created.undo).toMatchObject({ id: expect.any(String) });
    expect(await panel.redeemUndo(created.undo!.id, true)).toMatchObject({ status: 200, body: { operation: "DELETE" } });
    expect(await panel.redeemUndo(created.undo!.id)).toMatchObject({ status: 404, body: { reason: "unavailable" } });
  } finally {
    close();
  }
});

// The generated Audit Logs code reads the trigger catalog through lib/triggers/read.ts, so an update
// brings the trigger library to a panel generated before it existed, and keeps the panel's
// lib/parsed-triggers.ts: its last verified catalog.
describe("the trigger library", () => {
  test("a panel generated before it existed gets it", async () => {
    const dir = generatedProject({ orm: "pure-sql" });
    fs.rmSync(path.join(dir, "lib", "triggers"), { recursive: true });
    fs.rmSync(path.join(dir, "lib", "parsed-triggers.ts"));
    fs.rmSync(path.join(dir, "scripts", "acaraje-triggers.ts"));
    writeSchema(dir, "pure-sql", sampleSchema("pure-sql").replace(/CREATE TABLE "Review" \([\s\S]*?\);\n?/, ""));
    fs.writeFileSync(path.join(dir, "dry-run.txt"), "");

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([]);
    expect(exists(dir, "lib", "triggers", "read.ts")).toBe(true);
    expect(exists(dir, "lib", "triggers", "types.d.ts")).toBe(true);
    expect(exists(dir, "scripts", "acaraje-triggers.ts")).toBe(true);
    expect(read(dir, "lib", "parsed-triggers.ts")).toContain('"status": "unavailable"');
  });

  test("an existing lib/parsed-triggers.ts is kept as it is", async () => {
    const dir = generatedProject({ orm: "pure-sql" });
    const verified: Triggers.ParsedTriggers = { status: "verified", inspectedAt: "2026-12-11T10:00:00.000Z", catalog: { dialect: "sqlite", triggers: [], capabilities: [], unidentified: 0 } };
    writeParsedTriggersFile(verified, dir);
    const before = read(dir, "lib", "parsed-triggers.ts");
    writeSchema(dir, "pure-sql", sampleSchema("pure-sql").replace(/CREATE TABLE "Review" \([\s\S]*?\);\n?/, ""));
    fs.writeFileSync(path.join(dir, "dry-run.txt"), "");

    const run = await runCommand("update-schema", dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([]);
    expect(read(dir, "lib", "parsed-triggers.ts")).toBe(before);
  });
});
