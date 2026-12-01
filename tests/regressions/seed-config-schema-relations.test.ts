import { cleanupProjects, generatedProject, read } from "../helpers/generated-project";
import { typeCheckPanel } from "../helpers/type-check";

// Regression (found by the production-build check added for the PR #14 re-audit, finding 8): the
// seed-config endpoints build a Schema.SchemaData from lib/parsed-schema.ts but left out
// `relations`, which SchemaData requires since the relational filters were added. A fresh REST
// panel failed `next build`; the tRPC router hid the same gap behind an `as Schema.SchemaData` cast.
jest.setTimeout(60000);
afterAll(cleanupProjects);

test("the REST seed-config route type-checks", () => {
  expect(typeCheckPanel(generatedProject({ orm: "pure-sql", api: "rest" }))).toBe("");
});

test("the tRPC seed router builds the schema with its relations, without a cast, and type-checks", () => {
  const dir = generatedProject({ orm: "prisma", api: "trpc" });
  const router = read(dir, "server", "trpc", "routers", "seed.ts");

  expect(router).not.toContain("as Schema.SchemaData");
  expect(router).toMatch(/relations: parsedSchema\.relations,/);
  expect(typeCheckPanel(dir)).toBe("");
});
