/**
 * FIELDS.config.mappings opts named model fields into a file or color control. The design file
 * checks each entry's own options; src/fields/validate.ts checks it against the schema at init and
 * update-schema; the generator writes the resolved mappings to lib/crud/field-mappings.ts, which the
 * forms and the server read. Unmapped fields keep their standard control.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { validateDesignConfig } from "../src/shared/design-config";
import { FieldMappingContext, validateFieldMappings } from "../src/fields/validate";
import { prismaParser } from "../src/steps/prisma-parser";
import { SQL_DB_TYPES, sqlParser } from "../src/steps/sql-parser";
import { loadUpdateConfig } from "../src/update/config";
import { buildUpdatePlan } from "../src/update/plan";
import { cleanupProjects, generatedProject, writeSchema } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  cleanupProjects();
});

function tmpFile(name: string, text: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-fields-"));
  tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, name), text);
  return path.join(dir, name);
}

const PRISMA = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum Status {
  DRAFT
  LIVE
}

model Product {
  id            String   @id @default(uuid())
  name          String
  coverPath     String?
  galleryPaths  Json?
  specSheetPath String
  accentColor   String?
  tags          String[]
  price         Int
  status        Status
  ownerId       String
  owner         Owner    @relation(fields: [ownerId], references: [id])
  externalId    String   @db.Uuid
  createdAt     DateTime @default(now())
}

model Owner {
  id       String    @id @default(uuid())
  products Product[]
}

model User {
  id    String @id
  image String?
}
`;

const COVER = { model: "Product", field: "coverPath", kind: "file", media: "image", allowExternalUrls: true };
const GALLERY = { model: "Product", field: "galleryPaths", kind: "file", media: "image", multiple: true, maxItems: 6 };
const SPEC = { model: "Product", field: "specSheetPath", kind: "file", media: "document", acceptedMimeTypes: ["application/pdf"] };
const ACCENT = { model: "Product", field: "accentColor", kind: "color", format: "hex" };

function mappingsOf(mappings: unknown[]) {
  const result = validateDesignConfig({ DATABASE: { config: { orm: "prisma" } }, FIELDS: { config: { mappings } } });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  return result.config.FIELDS.config.mappings;
}

function designIssues(mappings: unknown[]): string[] {
  const result = validateDesignConfig({ DATABASE: { config: { orm: "prisma" } }, FIELDS: { config: { mappings } } });
  if (result.ok) throw new Error(`expected ${JSON.stringify(mappings)} to be rejected`);
  return result.issues;
}

describe("FIELDS in acaraje-design.json", () => {
  test("is optional and defaults to no mappings", () => {
    const result = validateDesignConfig({ DATABASE: { config: { orm: "prisma" } } });
    expect(result.ok && result.config.FIELDS).toEqual({ config: { mappings: [] } });
  });

  test("fills each mapping's defaults and keeps the options it was given", () => {
    expect(mappingsOf([COVER, GALLERY, SPEC, { model: "Product", field: "accentColor", kind: "color" }])).toEqual([
      { ...COVER, multiple: false },
      { ...GALLERY, allowExternalUrls: false },
      { ...SPEC, multiple: false, allowExternalUrls: false },
      { model: "Product", field: "accentColor", kind: "color", format: "hex" },
    ]);
  });

  test("normalizes MIME types and accepts type families", () => {
    expect(mappingsOf([{ ...SPEC, acceptedMimeTypes: [" Application/PDF ", "text/*"] }])[0]).toMatchObject({
      acceptedMimeTypes: ["application/pdf", "text/*"],
    });
  });

  test.each([
    ["maxItems on a single file", { ...COVER, maxItems: 2 }, "FIELDS.config.mappings.0.maxItems: only applies when multiple is true"],
    ["a non-image type on an image field", { ...COVER, acceptedMimeTypes: ["image/png", "application/pdf"] }, "FIELDS.config.mappings.0.acceptedMimeTypes.1"],
    ["a malformed MIME type", { ...SPEC, acceptedMimeTypes: ["pdf"] }, "must be a MIME type"],
    ["an empty MIME type list", { ...SPEC, acceptedMimeTypes: [] }, "List at least one MIME type"],
    ["a zero size limit", { ...SPEC, maxSizeBytes: 0 }, "maxSizeBytes must be greater than 0"],
    ["a fractional item limit", { ...GALLERY, maxItems: 1.5 }, "maxItems must be a whole number"],
    ["an unknown media", { ...COVER, media: "video" }, "FIELDS.config.mappings.0.media"],
    ["an unknown kind", { model: "Product", field: "name", kind: "password" }, "FIELDS.config.mappings.0.kind"],
    ["an unknown color format", { ...ACCENT, format: "cmyk" }, "FIELDS.config.mappings.0.format"],
    ["a file option on a color", { ...ACCENT, multiple: true }, "FIELDS.config.mappings.0"],
    ["a missing field name", { model: "Product", kind: "color" }, "FIELDS.config.mappings.0.field"],
  ])("rejects %s", (_label, mapping, expected) => {
    expect(designIssues([mapping]).join("\n")).toContain(expected);
  });

  test("rejects a field mapped twice", () => {
    expect(designIssues([COVER, { ...ACCENT, field: "coverPath" }])).toEqual([
      "FIELDS.config.mappings.1: Product.coverPath is mapped more than once",
    ]);
  });
});

describe("validateFieldMappings against the schema", () => {
  const prisma = prismaParser(tmpFile("schema.prisma", PRISMA));
  const prismaContext: FieldMappingContext = { orm: "prisma", provider: "postgresql" };

  const issuesFor = (mappings: unknown[], schema = prisma, context = prismaContext) => {
    const result = validateFieldMappings(mappingsOf(mappings), schema, context);
    return result.ok ? [] : result.issues;
  };

  test("accepts single files and colors in String fields and a multiple field in a Json field", () => {
    expect(validateFieldMappings(mappingsOf([COVER, GALLERY, SPEC, ACCENT]), prisma, prismaContext)).toEqual({ ok: true });
  });

  test("reports every problem at once, naming the model, the field and the reason", () => {
    expect(
      issuesFor([
        { ...COVER, multiple: true },
        { ...GALLERY, multiple: false, maxItems: undefined },
        { ...ACCENT, field: "price" },
        { ...COVER, model: "Invoice" },
        { ...COVER, field: "heroPath" },
      ]),
    ).toEqual([
      'FIELDS.config.mappings: Product.coverPath: an ordered list of files needs a Json field, but "coverPath" is String',
      'FIELDS.config.mappings: Product.galleryPaths: a file needs a String field, but "galleryPaths" is Json',
      'FIELDS.config.mappings: Product.price: a color needs a String field, but "price" is Int',
      'FIELDS.config.mappings: Invoice.coverPath: model "Invoice" was not found in the schema',
      'FIELDS.config.mappings: Product.heroPath: field "heroPath" was not found on model "Product"',
    ]);
  });

  test.each([
    ["a relation", "owner", '"owner" is a relation, not a field'],
    ["a foreign key", "ownerId", '"ownerId" is a foreign key'],
    ["the id", "id", '"id" is the record\'s id'],
    ["a scalar list", "tags", '"tags" is a list field; a file needs a String field'],
    ["an enum", "status", '"status" is an enum'],
    ["a timestamp", "createdAt", '"createdAt" is a timestamp the panel doesn\'t edit'],
    ["a UUID column", "externalId", 'a file needs a String field, but "externalId" is String'],
  ])("rejects mapping %s", (_label, field, reason) => {
    expect(issuesFor([{ ...COVER, field }])).toEqual([`FIELDS.config.mappings: Product.${field}: ${reason}`]);
  });

  test("names the Better Auth models that stay out of the panel", () => {
    expect(issuesFor([{ ...COVER, model: "User", field: "image" }], prisma, { ...prismaContext, excludedModels: ["User"] })).toEqual([
      'FIELDS.config.mappings: User.image: model "User" belongs to Better Auth and stays out of the panel\'s forms',
    ]);
  });

  const SQL = (jsonType: string) => `CREATE TABLE "Product" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "coverPath" VARCHAR(512),
  "galleryPaths" ${jsonType},
  "accentColor" TEXT
);
`;

  test.each([
    ["sqlite", "JSON", true],
    ["sqlite", "TEXT", true],
    ["postgresql", "JSONB", true],
    ["postgresql", "JSON", true],
    ["postgresql", "TEXT", false],
    ["mysql", "JSON", true],
    ["mysql", "LONGTEXT", false],
  ] as const)("a pure-SQL %s table keeps a multiple field in a %s column: %s", (provider, jsonType, fits) => {
    const schema = sqlParser(tmpFile("schema.sql", SQL(jsonType)), SQL_DB_TYPES[provider]);
    const issues = issuesFor([COVER, GALLERY, ACCENT], schema, { orm: "pure-sql", provider });
    if (fits) expect(issues).toEqual([]);
    else expect(issues).toEqual([expect.stringMatching(/^FIELDS\.config\.mappings: Product\.galleryPaths: an ordered list of files needs a JSON column, but "galleryPaths" is /)]);
  });
});

describe("generated lib/crud/field-mappings.ts", () => {
  test("serves every resolved mapping by model and field, and null for unmapped fields", () => {
    const dir = generatedProject({ orm: "prisma", schema: PRISMA, fieldMappings: [COVER, GALLERY, SPEC, ACCENT] });
    const mod = loadGeneratedModule(dir, "lib/crud/field-mappings.ts");

    expect(mod.fieldMapping("Product", "coverPath")).toEqual({
      kind: "file",
      media: "image",
      multiple: false,
      acceptedMimeTypes: null,
      maxSizeBytes: null,
      maxItems: null,
      allowExternalUrls: true,
    });
    expect(mod.fieldMapping("Product", "galleryPaths")).toMatchObject({ multiple: true, maxItems: 6, allowExternalUrls: false });
    expect(mod.fieldMapping("Product", "specSheetPath")).toMatchObject({ media: "document", acceptedMimeTypes: ["application/pdf"] });
    expect(mod.fieldMapping("Product", "accentColor")).toEqual({ kind: "color", format: "hex" });
    expect(mod.fieldMapping("Product", "name")).toBeNull();
    expect(mod.fieldMapping("Owner", "id")).toBeNull();
    expect(mod.fieldMapping("Product", "toString")).toBeNull();
    expect(Object.keys(mod.modelFieldMappings("Product"))).toEqual(["coverPath", "galleryPaths", "specSheetPath", "accentColor"]);
    expect(mod.modelFieldMappings("Owner")).toEqual({});
  });

  test("is written with no mappings when the design has none", () => {
    const dir = generatedProject({ orm: "pure-sql" });
    expect(loadGeneratedModule(dir, "lib/crud/field-mappings.ts").FIELD_MAPPINGS).toEqual({});
  });
});

describe("update-schema", () => {
  const planFor = (dir: string) => {
    const config = loadUpdateConfig(dir);
    if (!config.ok) throw new Error(config.message);
    return buildUpdatePlan(config.config, dir);
  };

  test("stops before changing anything when a mapped field was removed or retyped", () => {
    const dir = generatedProject({ orm: "prisma", schema: PRISMA, fieldMappings: [COVER, GALLERY, ACCENT] });
    writeSchema(dir, "prisma", PRISMA.replace(/  coverPath .*\n/, "").replace("galleryPaths  Json?", "galleryPaths  String?"));

    const plan = planFor(dir);
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.message).toContain('Product.coverPath: field "coverPath" was not found on model "Product"');
    expect(plan.message).toContain('Product.galleryPaths: an ordered list of files needs a Json field, but "galleryPaths" is String');
    expect(plan.message).toContain("Nothing was changed and no migration ran.");
  });

  test("goes ahead when the mapped fields still fit", () => {
    const dir = generatedProject({ orm: "prisma", schema: PRISMA, fieldMappings: [COVER, GALLERY, ACCENT] });
    writeSchema(dir, "prisma", PRISMA.replace("  price         Int\n", "  price         Int\n  weight        Float?\n"));
    expect(planFor(dir).ok).toBe(true);
  });
});
