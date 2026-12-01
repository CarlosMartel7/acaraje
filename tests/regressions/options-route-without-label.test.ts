import { cleanupProjects, generatedProject } from "../helpers/generated-project";
import { typeCheckPanel } from "../helpers/type-check";

// Regression (PR #14 audit, finding 8): the Prisma REST options route of a model with no label
// field (name, title, email, ...) was generated with an empty entry in its `select` object
// (`id: true, ,`), so it didn't parse and the panel couldn't build. The sample schema's Order,
// OrderItem and Review models have no label field.
jest.setTimeout(60000);
afterAll(cleanupProjects);

test("a Prisma REST panel's routes type-check, including models without a label field", () => {
  expect(typeCheckPanel(generatedProject({ orm: "prisma", api: "rest" }))).toBe("");
});
