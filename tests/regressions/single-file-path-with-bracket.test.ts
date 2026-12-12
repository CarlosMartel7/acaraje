import fs from "fs";
import os from "os";
import path from "path";

import { validateDesignConfig } from "../../src/shared/design-config";
import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { loadGeneratedModule } from "../helpers/generated-module";

// Regression: a single file field's path that starts with "[" (a valid name such as
// "[draft]cover.png") was read as a malformed JSON list, so the record form loaded the field empty
// and an edit of another field sent null, disconnecting the file from the record. Only a multiple
// field's value is decoded as a list; a single field's path is read literally.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-bracket-path-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function generated() {
  fs.writeFileSync(
    path.join(dir, "schema.prisma"),
    `datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n\nmodel Product {\n  id String @id @default(uuid())\n  name String\n  coverPath String?\n  galleryPaths Json\n}\n`,
  );
  const result = validateDesignConfig({
    DATABASE: { config: { orm: "prisma" } },
    FIELDS: {
      config: {
        mappings: [
          { model: "Product", field: "coverPath", kind: "file", media: "image" },
          { model: "Product", field: "galleryPaths", kind: "file", media: "image", multiple: true },
        ],
      },
    },
  });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  const schema = prismaParser(path.join(dir, "schema.prisma"));
  generateCRUD(schema, "prisma", "rest", dir, result.config.FIELDS.config.mappings);
  return {
    fields: schema.models[0].fields as unknown as Schema.Field[],
    form: loadGeneratedModule(dir, "lib/crud/build-form-schema.ts"),
    mappings: loadGeneratedModule(dir, "lib/crud/field-mappings.ts").modelFieldMappings("Product"),
    values: loadGeneratedModule(dir, "lib/crud/field-values.ts"),
  };
}

test("a single file path starting with [ is kept when another field is edited", () => {
  const { fields, form, mappings, values } = generated();

  const cover = values.readFileReferences("[draft]cover.png", false);
  expect(cover).toEqual(["[draft]cover.png"]);
  expect(form.coerceFormValues(fields, { name: "Renamed", coverPath: cover, galleryPaths: [] }, mappings).coverPath)
    .toBe("[draft]cover.png");

  // A multiple field still decodes its JSON list, including names that start with "[".
  expect(values.readFileReferences('["[draft]a.png","b.png"]', true)).toEqual(["[draft]a.png", "b.png"]);
});
