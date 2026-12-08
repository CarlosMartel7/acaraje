import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule } from "../helpers/generated-module";
import { cleanupProjects, generatedProject, read, writeSchema } from "../helpers/generated-project";
import { runCommand } from "../helpers/run-command";

// `prisma migrate diff --exit-code` answering 2: the database doesn't match the schema yet.
jest.mock("child_process", () => ({ execSync: jest.fn(), spawnSync: jest.fn(() => ({ status: 2, stdout: "", stderr: "" })) }));

// Regression (PR #20 audit, finding 4): the parsers treated the name AcarajeImportBatch (or the
// table name acaraje_import_batches) as proof that a model was Data Import's ledger, so a project
// model of that name vanished from the generated panel. Only the genuine ledger (its table mapping
// and columns) is bookkeeping; any other model keeps its CRUD table, and the name collision is
// reported instead of letting imports write their ledger into the project's table.

const SAMPLE_DBS = path.join(__dirname, "..", "sampleDBs");
const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  cleanupProjects();
});

function write(file: string, text: string): { dir: string; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-ledger-collision-"));
  tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, file), text);
  return { dir, file: path.join(dir, file) };
}

const projectBatchModel = `
model AcarajeImportBatch {
  id    String @id @default(uuid())
  label String

  @@map("customer_batches")
}
`;

test("a Prisma project model named AcarajeImportBatch stays a panel table, and blocks imports with the reason", () => {
  const base = fs.readFileSync(path.join(SAMPLE_DBS, "schema.prisma"), "utf-8");
  const { dir, file } = write("schema.prisma", base + projectBatchModel);
  const schema = prismaParser(file);

  expect(schema.models.map((m) => m.name)).toContain("AcarajeImportBatch");

  generateCRUD(schema, "prisma", "rest", dir);
  expect(fs.existsSync(path.join(dir, "app", "api", "crud", "AcarajeImportBatch", "route.ts"))).toBe(true);
  const { importSchema } = loadGeneratedModule(dir, "lib/import/import-schema.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });
  for (const config of Object.values<any>(importSchema.models)) {
    expect(config.importable).toBe(false);
    expect(config.reason).toMatch(/AcarajeImportBatch/);
  }
});

test("a SQL project table named acaraje_import_batches stays a panel table, and blocks imports with the reason", () => {
  const base = fs.readFileSync(path.join(SAMPLE_DBS, "schema.sqlite.sql"), "utf-8");
  const { dir, file } = write(
    "schema.sql",
    `${base}\nCREATE TABLE "acaraje_import_batches" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "customer" TEXT NOT NULL,\n  "total" INTEGER NOT NULL\n);\n`,
  );
  const schema = sqlParser(file, "Sqlite");

  expect(schema.models.map((m) => m.name)).toContain("acaraje_import_batches");

  generateCRUD(schema, "pure-sql", "rest", dir);
  const { importSchema } = loadGeneratedModule(dir, "lib/import/import-schema.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });
  expect(importSchema.models.User.importable).toBe(false);
  expect(importSchema.models.User.reason).toMatch(/acaraje_import_batches/);
});

test("update-schema warns that Data Import will be off, naming the model to rename", async () => {
  const dir = generatedProject({ orm: "prisma" });
  writeSchema(dir, "prisma", read(dir, "prisma", "schema.prisma") + projectBatchModel);

  const run = await runCommand("update-schema", dir, { args: [{ dryRun: true }] });

  expect(run.output.join("\n")).toMatch(/Data Import will be off in the panel\. The schema's model AcarajeImportBatch isn't Data Import's ledger/);
});
