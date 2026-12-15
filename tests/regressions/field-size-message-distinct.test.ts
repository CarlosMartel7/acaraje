import fs from "fs";
import os from "os";
import path from "path";

import { validateDesignConfig } from "../../src/shared/design-config";
import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { loadGeneratedModule } from "../helpers/generated-module";

// Regression: a file over a field's size limit was described with both sizes rounded up to whole
// KB, so a 1,600-byte file over a 1,500-byte limit read "is 2 KB, more than the 2 KB this field
// accepts". When the rounded sizes match, the message must show exact bytes.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-field-size-message-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a file just over a field's size limit is described with sizes that differ", async () => {
  fs.writeFileSync(
    path.join(dir, "schema.prisma"),
    `datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n\nmodel Product {\n  id String @id @default(uuid())\n  coverPath String?\n}\n`,
  );
  const result = validateDesignConfig({
    DATABASE: { config: { orm: "prisma" } },
    FIELDS: { config: { mappings: [{ model: "Product", field: "coverPath", kind: "file", media: "image", maxSizeBytes: 1500 }] } },
  });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  const schema = prismaParser(path.join(dir, "schema.prisma"));
  generateCRUD(schema, "prisma", "rest", dir, result.config.FIELDS.config.mappings);

  const storage = { getObjectStorage: () => ({ fileInfo: async () => ({ size: 1600, contentType: "image/png", version: "v1", lastModified: new Date() }) }) };
  const { prepareMappedFields } = loadGeneratedModule(dir, "lib/crud/field-writes.ts", { "@/lib/storage": storage, "@/lib/parsed-schema": { parsedSchema: schema } });

  await expect(prepareMappedFields("Product", { coverPath: "products/cover.png" }, { action: "create" })).rejects.toMatchObject({
    fieldIssues: [{ field: "coverPath", message: '"products/cover.png" is 1,600 bytes, more than the 1,500 bytes this field accepts' }],
  });
});
