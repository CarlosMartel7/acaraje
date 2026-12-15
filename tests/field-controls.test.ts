/**
 * The record forms' side of mapped fields: DynamicForm renders a Drive file picker or a color
 * picker for each mapped field (components/routes/crud/fields/), its form schema validates them
 * client-side, and its submission always sends them, so a cleared field reaches the server. The
 * server's field issues come back on the REST error (ApiError.fieldIssues) or the tRPC error's data.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { generateComponents } from "../src/steps/generate-components";
import { prismaParser } from "../src/steps/prisma-parser";
import { validateDesignConfig } from "../src/shared/design-config";
import writeQueryApi from "../templates/lib/query/api";
import { loadGeneratedModule } from "./helpers/generated-module";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-field-controls-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

const PRISMA = `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Product {
  id           String  @id @default(uuid())
  name         String
  coverPath    String?
  specPath     String
  galleryPaths Json
  accentColor  String?
}
`;

function generated() {
  const schemaDir = tmpDir("schema");
  fs.writeFileSync(path.join(schemaDir, "schema.prisma"), PRISMA);
  const schema = prismaParser(path.join(schemaDir, "schema.prisma"));
  const result = validateDesignConfig({
    DATABASE: { config: { orm: "prisma" } },
    FIELDS: {
      config: {
        mappings: [
          { model: "Product", field: "coverPath", kind: "file", media: "image" },
          { model: "Product", field: "specPath", kind: "file", media: "document" },
          { model: "Product", field: "galleryPaths", kind: "file", media: "image", multiple: true, maxItems: 2 },
          { model: "Product", field: "accentColor", kind: "color" },
        ],
      },
    },
  });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  const dir = tmpDir("panel");
  generateCRUD(schema, "prisma", "rest", dir, result.config.FIELDS.config.mappings);
  const fields = schema.models[0].fields as unknown as Schema.Field[];
  const form = loadGeneratedModule(dir, "lib/crud/build-form-schema.ts");
  const mappings = loadGeneratedModule(dir, "lib/crud/field-mappings.ts").modelFieldMappings("Product");
  const values = loadGeneratedModule(dir, "lib/crud/field-values.ts");
  return { fields, form, mappings, values };
}

describe("form schema and submission for mapped fields", () => {
  const { fields, form, mappings } = generated();
  const schema = form.buildFormSchema(fields, [], mappings);
  const errorsOf = (values: Record<string, unknown>) => {
    const result = schema.safeParse(values);
    return result.success ? {} : Object.fromEntries(result.error.issues.map((issue: any) => [issue.path.join("."), issue.message]));
  };
  const VALID = { name: "Lamp", coverPath: [], specPath: ["docs/spec.pdf"], galleryPaths: ["a.png"], accentColor: "#aabbcc" };

  test("accepts a complete selection, an empty optional file and an empty color", () => {
    expect(errorsOf(VALID)).toEqual({});
    expect(errorsOf({ ...VALID, accentColor: "" })).toEqual({});
  });

  test("refuses an empty required file, too many items and a malformed color", () => {
    expect(errorsOf({ ...VALID, specPath: [], galleryPaths: ["a.png", "b.png", "c.png"], accentColor: "blue" })).toEqual({
      specPath: "is required",
      galleryPaths: "holds at most 2 files",
      accentColor: "Write the color as #RRGGBB",
    });
    expect(errorsOf({ ...VALID, galleryPaths: [] })).toEqual({ galleryPaths: "needs at least one file" });
  });

  test("always sends mapped fields: null for an empty single file or color, the ordered list for multiple", () => {
    expect(form.coerceFormValues(fields, { ...VALID, galleryPaths: ["b.png", "a.png"], accentColor: "" }, mappings)).toEqual({
      name: "Lamp",
      coverPath: null,
      specPath: "docs/spec.pdf",
      galleryPaths: ["b.png", "a.png"],
      accentColor: null,
    });
  });

  test("an edit of another field sends the stored file references back unchanged", () => {
    const stored = { name: "Lamp", coverPath: "[draft]cover.png", specPath: "docs/[v2]spec.pdf", galleryPaths: '["[a].png","b.png"]', accentColor: "#aabbcc" };
    const loaded = Object.fromEntries(Object.entries(mappings).map(([field, mapping]) => [field, form.mappedFieldDefault(mapping, stored[field as keyof typeof stored])]));
    expect(loaded).toEqual({ coverPath: ["[draft]cover.png"], specPath: ["docs/[v2]spec.pdf"], galleryPaths: ["[a].png", "b.png"], accentColor: "#aabbcc" });
    expect(form.coerceFormValues(fields, { ...loaded, name: "Renamed" }, mappings)).toEqual({
      name: "Renamed",
      coverPath: "[draft]cover.png",
      specPath: "docs/[v2]spec.pdf",
      galleryPaths: ["[a].png", "b.png"],
      accentColor: "#aabbcc",
    });
  });

  test("leaves unmapped forms exactly as before", () => {
    const plain = form.buildFormSchema(fields, []);
    expect(plain.safeParse({ name: "Lamp", specPath: "docs/spec.pdf", galleryPaths: "[]" }).success).toBe(true);
    expect(form.coerceFormValues(fields, { name: "Lamp", coverPath: "", specPath: "x" })).toEqual({ name: "Lamp", specPath: "x" });
  });
});

describe("client helpers", () => {
  const { values } = generated();

  test("reads a single field's path literally and a multiple field's list", () => {
    expect(values.readFileReferences("a/b.png", false)).toEqual(["a/b.png"]);
    expect(values.readFileReferences("[draft]b.png", false)).toEqual(["[draft]b.png"]);
    expect(values.readFileReferences(["x.png"], false)).toEqual([]);
    expect(values.readFileReferences("a/b.png", true)).toEqual(["a/b.png"]);
    expect(values.readFileReferences('["x.png","y.png"]', true)).toEqual(["x.png", "y.png"]);
    expect(values.readFileReferences(["x.png", 3, ""], true)).toEqual(["x.png"]);
    expect(values.readFileReferences({ a: 1 }, true)).toEqual([]);
    expect(values.readFileReferences(null, true)).toEqual([]);
    expect(values.readFileReferences("[not json", true)).toEqual([]);
  });

  test("finds field issues on REST and tRPC errors only", () => {
    const issue = { field: "coverPath", message: "was not found in storage" };
    expect(values.fieldIssuesOf(Object.assign(new Error("x"), { fieldIssues: [issue] }))).toEqual([issue]);
    expect(values.fieldIssuesOf({ data: { fieldIssues: [issue, { nope: true }] } })).toEqual([issue]);
    expect(values.fieldIssuesOf(new Error("boom"))).toEqual([]);
    expect(values.fieldIssuesOf(null)).toEqual([]);
  });

  test("guesses common types from a file name and names references", () => {
    expect(values.guessMimeType("photos/Cat.JPG")).toBe("image/jpeg");
    expect(values.guessMimeType("README")).toBeNull();
    expect(values.guessMimeType("archive.xyz")).toBeNull();
    expect(values.referenceName("products/2026/cover.png")).toBe("cover.png");
    expect(values.referenceName("https://cdn.example.com/a/My%20File.pdf?x=1")).toBe("My File.pdf");
  });

  test("the REST client keeps a refused save's field issues on its error", async () => {
    const dir = tmpDir("api");
    fs.mkdirSync(path.join(dir, "lib", "query"), { recursive: true });
    fs.writeFileSync(path.join(dir, "lib", "query", "api.ts"), writeQueryApi().toString());
    const { apiMutate } = loadGeneratedModule(dir, "lib/query/api.ts");
    const issue = { field: "coverPath", message: "was not found in storage" };
    const realFetch = global.fetch;
    global.fetch = (async () => new Response(JSON.stringify({ error: "coverPath: was not found", fieldIssues: [issue] }), { status: 422 })) as any;
    try {
      await expect(apiMutate("/api/crud/Product", { method: "POST", body: {} })).rejects.toMatchObject({ status: 422, fieldIssues: [issue] });
    } finally {
      global.fetch = realFetch;
    }
  });
});

describe("generated components", () => {
  const dir = tmpDir("components");
  generateComponents("Acaraje", "rest", dir);
  const read = (file: string) => fs.readFileSync(path.join(dir, "components", file), "utf-8");

  test("writes the picker, file field and color field, and the form renders them for mapped fields", () => {
    expect(read("routes/crud/fields/file-picker-dialog.tsx")).toContain("export function FilePickerDialog");
    expect(read("routes/crud/fields/file-field.tsx")).toContain("export function FileField");
    expect(read("routes/crud/fields/color-field.tsx")).toContain("export function ColorField");
    const form = read("routes/crud/dynamic-form.tsx");
    expect(form).toContain('from "@/components/routes/crud/fields/file-field"');
    expect(form).toContain('from "@/components/routes/crud/fields/color-field"');
    expect(form).toContain("modelFieldMappings(modelName)");
  });

  test("the form and the record list read stored references by the field's shape", () => {
    expect(read("routes/crud/dynamic-form.tsx")).toContain("mappedFieldDefault(mapping, initialData?.[key])");
    expect(read("routes/crud/[model]/index.tsx")).toContain("readFileReferences(value, mapping.multiple)");
  });

  test("the picker applies only on Apply and reads Drive only while open", () => {
    const picker = read("routes/crud/fields/file-picker-dialog.tsx");
    expect(picker).toContain("onClick={() => onApply(draft)}");
    expect(read("routes/crud/fields/file-field.tsx")).toContain("{picking && (");
  });

  test("the new and edit pages pass the model's own name and the server's field issues; duplication keeps standard controls", () => {
    for (const page of ["new", "edit"]) {
      const content = read(`routes/crud/[model]/${page}/index.tsx`);
      expect(content).toContain("modelName={modelDef.name}");
      expect(content).toContain("fieldIssues={fieldIssues}");
      expect(read(`routes/crud/[model]/${page}/[[api-calls]].tsx`)).toContain("fieldIssuesOf(");
    }
    expect(read("routes/crud/[model]/duplicate-modal.tsx")).toContain("useFieldMappings={false}");
  });
});
