import { authModelNames, panelSchema, withoutAuthModels } from "../src/auth/panel-schema";
import { validateDesignConfig } from "../src/shared/design-config";
import { PRISMA_STANDARD, SQLITE_STANDARD, authConfig, cleanupSchemas, parse } from "./helpers/better-auth-fixtures";

afterAll(cleanupSchemas);

// Better Auth's tables plus business tables that point at the user table.
const SQL = `${SQLITE_STANDARD}
CREATE TABLE "Product" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "ownerId" INTEGER NOT NULL REFERENCES "User"("id"),
  "categoryId" INTEGER REFERENCES "Category"("id")
);

CREATE TABLE "Category" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL
);
`;

describe("withoutAuthModels", () => {
  test("lists the four mapped models, defaults included", () => {
    expect(authModelNames(authConfig({ models: { session: { model: "LoginSession" } } }))).toEqual([
      "User",
      "LoginSession",
      "Account",
      "Verification",
    ]);
  });

  test("drops the auth tables and their relations; a SQL foreign key to one becomes a plain column", () => {
    const result = withoutAuthModels(parse(SQL, "sqlite"), authConfig({}, "pure-sql"));
    if (!result.ok) throw new Error(result.issues.join("\n"));
    const { schema } = result;

    expect(schema.models.map((model) => model.name)).toEqual(["Product", "Category"]);
    expect(schema.relations).toEqual([expect.objectContaining({ from: "Product", fromField: "categoryId", to: "Category" })]);
    const fields = Object.fromEntries(schema.models[0].fields.map((field) => [field.name, field]));
    expect(fields.ownerId).toMatchObject({ isRelation: false, relationFields: [] });
    expect(fields.ownerId.attributes).not.toContain("FOREIGN KEY");
    // A relation between business tables is kept as it was.
    expect(fields.categoryId).toMatchObject({ isRelation: true, relationFields: ["categoryId"] });
  });

  test("drops Prisma relation fields that point at an auth model", () => {
    const schema = PRISMA_STANDARD.concat(`
model Note {
  id       String  @id
  authorId String
  author   User    @relation(fields: [authorId], references: [id])
}
`);
    const result = withoutAuthModels(parse(schema, "prisma"), authConfig());
    if (!result.ok) throw new Error(result.issues.join("\n"));

    expect(result.schema.models.map((model) => model.name)).toEqual(["Note"]);
    expect(result.schema.models[0].fields.map((field) => field.name)).toEqual(["id", "authorId"]);
    expect(result.schema.relations).toEqual([]);
  });

  test("stops when a mapped model isn't in the schema, since it couldn't be kept out", () => {
    const result = withoutAuthModels(parse(PRISMA_STANDARD, "prisma"), authConfig({ models: { verification: { model: "Token" } } }));

    expect(result).toEqual({ ok: false, issues: ['AUTH.config.models.verification.model: model "Token" was not found in the schema'] });
  });
});

describe("panelSchema", () => {
  test("leaves an environment-based design's schema untouched", () => {
    const design = validateDesignConfig({ DATABASE: { config: { orm: "prisma" } } });
    if (!design.ok) throw new Error(design.issues.join("\n"));
    const schema = parse(PRISMA_STANDARD, "prisma");

    expect(panelSchema(schema, design.config)).toEqual({ ok: true, schema });
  });
});
