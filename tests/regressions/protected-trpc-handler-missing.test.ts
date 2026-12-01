import fs from "fs";
import path from "path";

import { cleanupProjects, exists, generatedProject, read, snapshot, writeSchema } from "../helpers/generated-project";
import { runCommand } from "../helpers/run-command";

// Regression (PR #14 audit, finding 4): protecting a tRPC model before its handler file existed
// skipped writing the handler but still imported it in the shared crud router, so the panel
// couldn't build. A protected handler that doesn't exist must block the update instead.
jest.mock("child_process", () => ({ execSync: jest.fn(), spawnSync: jest.fn(() => ({ status: 0, stdout: "", stderr: "" })) }));

afterAll(cleanupProjects);

const SHOP = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model products {
  id   String @id @default(uuid())
  name String
}
`;
const WITH_INVOICES = SHOP + "\nmodel invoices {\n  id     String @id @default(uuid())\n  number String\n}\n";
const HANDLER = path.join("server", "trpc", "routers", "crud", "models", "invoices.ts");

function project() {
  const dir = generatedProject({ orm: "prisma", api: "trpc", schema: SHOP, protectedRoutes: ["invoices"] });
  writeSchema(dir, "prisma", WITH_INVOICES);
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  return dir;
}

test("a protected tRPC model without a handler file blocks the update, leaving the router alone", async () => {
  const dir = project();
  const before = snapshot(dir);

  const run = await runCommand("update-schema", dir);

  expect(run.exitCodes).toEqual([1]);
  expect(run.output.join("\n")).toContain(`Protected route "invoices" has no handler at ${HANDLER.split(path.sep).join("/")}`);
  expect(snapshot(dir)).toEqual(before);
});

test("the dry run reports it as a blocking error", async () => {
  const dir = project();

  await runCommand("update-schema", dir, { args: [{ dryRun: true }] });

  expect(read(dir, "dry-run.txt")).toContain('[error] Protected route "invoices" has no handler');
});

test("a protected tRPC model whose custom handler already exists is kept and wired", async () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, HANDLER), "// hand-written\nexport const handlers = {} as never;\n");

  const run = await runCommand("update-schema", dir);

  expect(run.exitCodes).toEqual([]);
  expect(read(dir, HANDLER)).toBe("// hand-written\nexport const handlers = {} as never;\n");
  expect(read(dir, "server", "trpc", "routers", "crud", "index.ts")).toContain('from "./models/invoices"');
  expect(exists(dir, "server", "trpc", "routers", "crud", "models", "products.ts")).toBe(true);
});
