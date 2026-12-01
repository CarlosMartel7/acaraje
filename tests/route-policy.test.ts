import fs from "fs";
import path from "path";

import { loadUpdateConfig } from "../src/update/config";
import { UpdatePlan, buildUpdatePlan } from "../src/update/plan";
import { routeFiles, routeIdentifiers } from "../src/update/routes";
import { cleanupProjects, generatedProject, sampleSchema, writeSchema } from "./helpers/generated-project";
import { ProjectOptions } from "./helpers/generated-project";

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
`;

// The plan update-schema would compute after the schema file changes to `nextSchema`.
function planAfter(options: ProjectOptions, nextSchema: (schema: string) => string): UpdatePlan {
  const dir = generatedProject(options);
  writeSchema(dir, options.orm, nextSchema(options.schema ?? sampleSchema(options.orm)));
  return planIn(dir);
}

function planIn(dir: string): UpdatePlan {
  const config = loadUpdateConfig(dir);
  if (!config.ok) throw new Error(config.message);
  const result = buildUpdatePlan(config.config, dir);
  if (!result.ok) throw new Error(result.message);
  return result.plan;
}

const decision = (plan: UpdatePlan, model: string) => plan.routes.routes.find((route) => route.model === model);
const fileActions = (plan: UpdatePlan, model: string) =>
  Object.fromEntries(plan.routes.files.filter((file) => file.model === model).map((file) => [file.path, file.action]));

describe("route identifiers", () => {
  test("name a model's routes by model and sub-route, mapped to the files generated for them", () => {
    expect(routeFiles("Product", "rest")).toEqual([
      { route: "Product", path: "app/api/crud/Product/route.ts" },
      { route: "Product/[id]", path: "app/api/crud/Product/[id]/route.ts" },
      { route: "Product/options", path: "app/api/crud/Product/options/route.ts" },
    ]);
    expect(routeFiles("Product", "trpc")).toEqual([{ route: "Product", path: "server/trpc/routers/crud/models/Product.ts" }]);
    expect(routeIdentifiers("Product", "trpc")).toEqual(["Product", "Product/[id]", "Product/options"]);
  });
});

describe("protected rename: products → manufacturers", () => {
  const plan = planAfter({ orm: "prisma", schema: SHOP, protectedRoutes: ["products"] }, (schema) =>
    schema.replace("model products {", "model manufacturers {"),
  );

  test("keeps the protected products route untouched and reports why", () => {
    expect(decision(plan, "products")).toMatchObject({ action: "preserve", conflict: "removed", protectedRoutes: ["products"] });
    expect(Object.values(fileActions(plan, "products"))).toEqual(["keep", "keep", "keep"]);
  });

  test("generates manufacturers as a new route instead of guessing a rename", () => {
    expect(decision(plan, "manufacturers")).toMatchObject({ action: "create" });
    expect(Object.values(fileActions(plan, "manufacturers"))).toEqual(["write", "write", "write"]);
    expect(plan.changeSet.changes).toContainEqual(expect.objectContaining({ kind: "possible-rename", model: "products" }));
  });
});

describe("unprotected routes", () => {
  test("are removed, files and folders, when their model leaves the schema", () => {
    const plan = planAfter({ orm: "prisma", schema: SHOP }, (schema) => schema.replace(/model orders \{[\s\S]*?\}\n/, ""));

    expect(decision(plan, "orders")).toMatchObject({ action: "remove", protectedRoutes: [] });
    expect(fileActions(plan, "orders")).toEqual({
      "app/api/crud/orders/route.ts": "remove",
      "app/api/crud/orders/[id]/route.ts": "remove",
      "app/api/crud/orders/options/route.ts": "remove",
    });
    expect(plan.routes.removableFolders).toEqual(
      expect.arrayContaining(["app/api/crud/orders", "app/api/crud/orders/[id]", "query/orders"]),
    );
    expect(plan.routes.wiredModels).toEqual(["products"]);
  });

  test("are regenerated when their model changes, and left alone in the plan when it doesn't", () => {
    const plan = planAfter({ orm: "prisma", schema: SHOP }, (schema) => schema.replace("price Int", "price Int\n  sku   String?"));

    expect(decision(plan, "products")).toMatchObject({ action: "update" });
    expect(decision(plan, "orders")).toMatchObject({ action: "unchanged" });
  });
});

describe("partly protected models", () => {
  test("keep only the protected sub-route when the model changes", () => {
    const plan = planAfter({ orm: "prisma", schema: SHOP, protectedRoutes: ["products/[id]"] }, (schema) =>
      schema.replace("price Int", "price Float"),
    );

    expect(decision(plan, "products")).toMatchObject({ action: "update", conflict: "changed", protectedRoutes: ["products/[id]"] });
    expect(fileActions(plan, "products")).toEqual({
      "app/api/crud/products/route.ts": "write",
      "app/api/crud/products/[id]/route.ts": "keep",
      "app/api/crud/products/options/route.ts": "write",
    });
  });

  test("keep the protected sub-route when the model is removed, and stay wired in tRPC", () => {
    const plan = planAfter({ orm: "prisma", api: "trpc", schema: SHOP, protectedRoutes: ["orders/options"] }, (schema) =>
      schema.replace(/model orders \{[\s\S]*?\}\n/, ""),
    );

    // In tRPC one handler file serves every procedure, so protecting a sub-route keeps the file.
    expect(decision(plan, "orders")).toMatchObject({ action: "preserve", conflict: "removed" });
    expect(fileActions(plan, "orders")).toEqual({ "server/trpc/routers/crud/models/orders.ts": "keep" });
    expect(plan.routes.wiredModels).toEqual(["orders", "products"]);
  });
});

describe("protection edge cases", () => {
  test("an unchanged protected route is preserved without a conflict", () => {
    const plan = planAfter({ orm: "prisma", schema: SHOP, protectedRoutes: ["orders"] }, (schema) => schema.replace("price Int", "price Float"));

    expect(decision(plan, "orders")).toEqual(expect.objectContaining({ action: "preserve", protectedRoutes: ["orders"] }));
    expect(decision(plan, "orders")?.conflict).toBeUndefined();
  });

  test("a new model never overwrites a hand-written route listed as protected", () => {
    const dir = generatedProject({ orm: "prisma", schema: SHOP, protectedRoutes: ["invoices/[id]"] });
    fs.mkdirSync(path.join(dir, "app", "api", "crud", "invoices", "[id]"), { recursive: true });
    fs.writeFileSync(path.join(dir, "app", "api", "crud", "invoices", "[id]", "route.ts"), "// hand-written\n");
    writeSchema(dir, "prisma", SHOP + "\nmodel invoices {\n  id String @id\n}\n");

    const plan = planIn(dir);

    expect(decision(plan, "invoices")).toMatchObject({ action: "create", conflict: "target-exists" });
    expect(fileActions(plan, "invoices")["app/api/crud/invoices/[id]/route.ts"]).toBe("keep");
  });

  test("reports protected identifiers that match no route, such as typos", () => {
    const plan = planAfter({ orm: "prisma", schema: SHOP, protectedRoutes: ["prodcuts", "orders"] }, (schema) => schema);

    expect(plan.routes.unmatchedProtectedRoutes).toEqual(["prodcuts"]);
  });

  test("ambiguous changes stay a removal plus an addition under raw SQL too", () => {
    const plan = planAfter({ orm: "pure-sql", protectedRoutes: ["Category"] }, (schema) =>
      schema.replace('CREATE TABLE "Category"', 'CREATE TABLE "Department"').replace(/REFERENCES "Category"/g, 'REFERENCES "Department"'),
    );

    expect(decision(plan, "Category")).toMatchObject({ action: "preserve", conflict: "removed" });
    expect(decision(plan, "Department")).toMatchObject({ action: "create" });
    expect(decision(plan, "Product")).toMatchObject({ action: "update" });
  });
});
