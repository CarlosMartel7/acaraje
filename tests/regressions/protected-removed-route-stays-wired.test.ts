import fs from "fs";
import path from "path";

import { cleanupProjects, generatedProject, read, snapshot, writeSchema } from "../helpers/generated-project";
import { runCommand } from "../helpers/run-command";

// Regression: after one update removed a protected model from lib/parsed-schema.ts, the next
// update no longer knew about it, so the tRPC crud router stopped dispatching to its preserved
// handler (and a "no-op" rerun rewrote the router).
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

model orders {
  id    String @id @default(uuid())
  total Int
}
`;

test("a protected route removed by an earlier update stays wired on later updates", async () => {
  const dir = generatedProject({ orm: "prisma", api: "trpc", schema: SHOP, protectedRoutes: ["orders"] });
  writeSchema(dir, "prisma", SHOP.replace(/model orders \{[\s\S]*?\}\n/, ""));
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  await runCommand("update-schema", dir);
  const afterFirst = snapshot(dir);

  const second = await runCommand("update-schema", dir);

  expect(second.questions).toEqual([]);
  expect(read(dir, "server", "trpc", "routers", "crud", "index.ts")).toContain('from "./models/orders"');
  expect(snapshot(dir)).toEqual(afterFirst);
});
