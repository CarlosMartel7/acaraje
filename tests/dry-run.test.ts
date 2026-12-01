import { loadUpdateConfig } from "../src/update/config";
import { buildUpdatePlan } from "../src/update/plan";
import { DRY_RUN_FILE, buildImpactReport } from "../src/update/report";
import { assessMigration, migrationSummary } from "../src/update/migration";
import { cleanupProjects, generatedProject, read, sampleSchema, snapshot, writeSchema } from "./helpers/generated-project";
import { runCommand } from "./helpers/run-command";

// `prisma migrate diff --exit-code` answering 2: the database doesn't match the schema yet.
jest.mock("child_process", () => ({ execSync: jest.fn(), spawnSync: jest.fn(() => ({ status: 2, stdout: "", stderr: "" })) }));

afterAll(cleanupProjects);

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

// products → manufacturers (products protected), reviews dropped (unprotected), orders changed.
const NEXT_SHOP = SHOP.replace("model products {", "model manufacturers {")
  .replace(/model reviews \{[\s\S]*?\}\n/, "")
  .replace("total Int", "total Int\n  note  String?");

function reportFor(dir: string) {
  const config = loadUpdateConfig(dir);
  if (!config.ok) throw new Error(config.message);
  const plan = buildUpdatePlan(config.config, dir);
  if (!plan.ok) throw new Error(plan.message);
  const migration = assessMigration(config.config, plan.plan.changeSet.changes.length > 0, dir);
  return buildImpactReport(config.config, plan.plan, migrationSummary(migration));
}

function sectionOf(report: string, title: string): string {
  const start = report.indexOf(`${title}\n${"-".repeat(title.length)}`);
  if (start === -1) throw new Error(`no "${title}" section`);
  const rest = report.slice(start);
  const end = rest.indexOf("\n\n");
  return end === -1 ? rest : rest.slice(0, end);
}

describe("buildImpactReport", () => {
  const dir = generatedProject({ orm: "prisma", schema: SHOP, protectedRoutes: ["products", "prodcuts"] });
  writeSchema(dir, "prisma", NEXT_SHOP);
  const report = reportFor(dir);

  test("lists created, updated, removed, preserved and conflicting routes", () => {
    expect(sectionOf(report.full, "Routes to create")).toContain("- manufacturers:");
    expect(sectionOf(report.full, "Routes to update")).toContain("- orders:");
    expect(sectionOf(report.full, "Routes to remove")).toContain("- reviews:");
    expect(sectionOf(report.full, "Protected routes preserved")).toContain("- products (protected: products):");
    expect(sectionOf(report.full, "Protected route conflicts")).toContain(
      "- products: its model was removed from the schema; the protected files are left untouched.",
    );
  });

  test("lists the affected files, warnings, migration requirement and the next command", () => {
    const files = sectionOf(report.full, "Affected files");
    expect(files).toContain("- write  app/api/crud/manufacturers/route.ts");
    expect(files).toContain("- remove app/api/crud/reviews/[id]/route.ts");
    expect(files).toContain("- keep   app/api/crud/products/route.ts (protected)");
    expect(files).toContain("- write  app/api/crud/orders/[id]/route.ts");

    const warnings = sectionOf(report.full, "Warnings");
    expect(warnings).toContain("products may have been renamed to manufacturers");
    expect(warnings).toContain('Protected route "prodcuts" matches no generated route');

    const migration = sectionOf(report.full, "Migration requirements");
    expect(migration).toContain("the database must match it");
    expect(migration).toContain("The database does not match the schema yet.");
    expect(migration).toContain("offer to run `npx prisma db push --schema prisma/schema.prisma`");
    expect(sectionOf(report.full, "Next command")).toContain("`npx acaraje update-schema`");
  });

  test("keeps the terminal summary to a few lines", () => {
    expect(report.summary.split("\n").length).toBeLessThanOrEqual(4);
    expect(report.summary).toContain("Routes: 1 to create, 1 to update, 1 to remove, 1 protected, 1 conflict.");
    expect(report.summary).not.toContain("app/api");
  });

  test("states plainly that it is not an execution plan", () => {
    expect(report.full).toContain("never reads it: it recalculates");
    expect(report.full).toContain("Schema: /prisma/schema.prisma\n");
  });
});

describe("buildImpactReport edge cases", () => {
  test("says there is nothing to update when the panel matches the schema", () => {
    const report = reportFor(generatedProject({ orm: "pure-sql" }));

    expect(report.hasChanges).toBe(false);
    expect(report.summary).toBe("The panel already matches the schema.");
    expect(sectionOf(report.full, "Next command")).toContain("Nothing to update");
    // Unchanged routes would be rewritten with identical content, so they aren't listed.
    expect(sectionOf(report.full, "Affected files")).toBe("Affected files\n--------------\nNone.");
  });

  test("points to fixing blocking errors before updating", () => {
    const dir = generatedProject({ orm: "prisma" });
    writeSchema(dir, "prisma", sampleSchema("prisma").replace(/provider\s*=\s*"postgresql"/, 'provider = "mysql"'));

    const report = reportFor(dir);

    expect(report.hasErrors).toBe(true);
    expect(report.summary).toContain("(1 blocking)");
    expect(sectionOf(report.full, "Next command")).toContain("Fix the errors above");
  });
});

describe("acaraje update-schema --dry-run", () => {
  test("writes dry-run.txt at the project root and changes nothing else", async () => {
    const dir = generatedProject({ orm: "prisma", schema: SHOP, protectedRoutes: ["products"] });
    writeSchema(dir, "prisma", NEXT_SHOP);
    const before = snapshot(dir);

    const run = await runCommand("update-schema", dir, { args: [{ dryRun: true }] });

    expect(run.exitCodes).toEqual([]);
    const after = snapshot(dir);
    expect(after[DRY_RUN_FILE]).toBe(reportFor(dir).full);
    delete after[DRY_RUN_FILE];
    expect(after).toEqual(before);
    expect(run.prompts.note).toHaveBeenCalledWith(expect.stringContaining("Routes:"), "Dry run");
  });

  test("writes the same report for the same project state", async () => {
    const dir = generatedProject({ orm: "pure-sql", protectedRoutes: ["Review"] });
    writeSchema(dir, "pure-sql", sampleSchema("pure-sql").replace(/CREATE TABLE "Review" \([\s\S]*?\);\n?/, ""));

    await runCommand("update-schema", dir, { args: [{ dryRun: true }] });
    const first = read(dir, DRY_RUN_FILE);
    await runCommand("update-schema", dir, { args: [{ dryRun: true }] });

    expect(read(dir, DRY_RUN_FILE)).toBe(first);
  });

  test("still requires the design contract", async () => {
    const dir = generatedProject({ orm: "prisma", withoutDesign: true });

    const run = await runCommand("update-schema", dir, { args: [{ dryRun: true }] });

    expect(run.exitCodes).toEqual([1]);
    expect(snapshot(dir)[DRY_RUN_FILE]).toBeUndefined();
  });
});
