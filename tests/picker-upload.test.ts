/**
 * Uploading from a record form's file picker: the upload names its field ("Model.field"), so the
 * Drive upload route and tRPC procedure apply the field's own type and size limits before storing
 * anything. A taken path is still a conflict, never an overwrite. The picker's client side decides
 * which files to send and reports each batch in one toast.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../src/steps/generate-storage";
import { generateComponents } from "../src/steps/generate-components";
import { validateDesignConfig } from "../src/shared/design-config";
import { writeFieldMappings } from "../templates/lib/crud/field-mappings";
import { fakeVercelBlob } from "./helpers/fake-vercel-blob";
import { loadGeneratedModule, nextServerStub, TRPCErrorStub, trpcRouterStub } from "./helpers/generated-module";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function panel(api: "rest" | "trpc"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-picker-upload-${api}-`));
  tmpDirs.push(dir);
  generateStorage({ provider: "vercel-blob", access: "private" }, api, dir);
  const result = validateDesignConfig({
    DATABASE: { config: { orm: "prisma" } },
    FIELDS: {
      config: {
        mappings: [
          { model: "Product", field: "coverPath", kind: "file", media: "image", acceptedMimeTypes: ["image/png"], maxSizeBytes: 8 },
          { model: "Product", field: "accentColor", kind: "color" },
        ],
      },
    },
  });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  fs.mkdirSync(path.join(dir, "lib", "crud"), { recursive: true });
  fs.writeFileSync(path.join(dir, "lib", "crud", "field-mappings.ts"), writeFieldMappings(result.config.FIELDS.config.mappings).toString());
  return dir;
}

function form(file: File, field?: string, folderId = "products/"): FormData {
  const data = new FormData();
  data.append("file", file);
  data.append("folderId", folderId);
  data.append("displayName", file.name);
  if (field !== undefined) data.append("field", field);
  return data;
}

describe("REST upload route", () => {
  const dir = panel("rest");
  // The route logs every refused upload; these refusals are the point of the tests.
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  async function post(data: FormData) {
    const store = fakeVercelBlob();
    store.seed("products/taken.png");
    const route = loadGeneratedModule(dir, "app/api/drive/upload/route.ts", { "next/server": nextServerStub, "@vercel/blob": store.sdk });
    const response = await route.POST(new Request("http://panel/api/drive/upload", { method: "POST", body: data }));
    return { status: response.status, body: response.body, puts: store.calls.filter((call) => call.op === "put").length };
  }

  test("stores a file that fits the field", async () => {
    const result = await post(form(new File(["png"], "cover.png", { type: "image/png" }), "Product.coverPath"));
    expect(result.status).toBe(200);
    expect(result.body.file.id).toBe("products/cover.png");
    expect(result.puts).toBe(1);
  });

  test("refuses a type or size the field doesn't accept, before storing it", async () => {
    const wrongType = await post(form(new File(["gif"], "cover.gif", { type: "image/gif" }), "Product.coverPath"));
    expect(wrongType.status).toBe(400);
    expect(wrongType.body.error).toBe('"cover.gif" is image/gif; Product.coverPath accepts image/png');
    const tooLarge = await post(form(new File(["123456789"], "big.png", { type: "image/png" }), "Product.coverPath"));
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body.error).toBe('"big.png" is 9 bytes, more than the 8 bytes Product.coverPath accepts');
    expect(wrongType.puts + tooLarge.puts).toBe(0);
  });

  test("refuses a field that isn't a mapped file field", async () => {
    for (const field of ["Product.accentColor", "Product.name", "nonsense"]) {
      const result = await post(form(new File(["png"], "cover.png", { type: "image/png" }), field));
      expect(result.status).toBe(400);
      expect(result.body.error).toBe(`"${field}" is not a file field`);
    }
  });

  test("a taken path is a conflict, not an overwrite, and Drive uploads without a field keep working", async () => {
    const taken = await post(form(new File(["png"], "taken.png", { type: "image/png" }), "Product.coverPath"));
    expect(taken.status).toBe(409);
    expect(taken.body.conflict.key).toBe("products/taken.png");
    expect(taken.puts).toBe(0);
    const drive = await post(form(new File(["anything at all"], "notes.txt", { type: "text/plain" })));
    expect(drive.status).toBe(200);
  });
});

describe("tRPC upload procedure", () => {
  test("applies the field's limits too", async () => {
    const dir = panel("trpc");
    const store = fakeVercelBlob();
    const stubs = { "@/server/trpc/init": trpcRouterStub(), "@trpc/server": { TRPCError: TRPCErrorStub }, "@vercel/blob": store.sdk };
    const { driveRouter } = loadGeneratedModule(dir, "server/trpc/routers/drive.ts", stubs);
    await expect(driveRouter.upload.call(form(new File(["gif"], "cover.gif", { type: "image/gif" }), "Product.coverPath"))).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: '"cover.gif" is image/gif; Product.coverPath accepts image/png',
    });
    await expect(driveRouter.upload.call(form(new File(["png"], "cover.png", { type: "image/png" }), "Product.coverPath"))).resolves.toMatchObject({
      status: "uploaded",
    });
    expect(store.calls.filter((call) => call.op === "put")).toHaveLength(1);
  });
});

describe("picker upload component", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-picker-upload-components-"));
  tmpDirs.push(dir);
  generateComponents("Acaraje", "rest", dir);
  const source = fs.readFileSync(path.join(dir, "components", "routes", "crud", "fields", "picker-upload.tsx"), "utf-8");

  test("names its field, offers the existing file or a new name on conflict, and never sends replaceVersion", () => {
    expect(source).toContain('formData.append("field", field)');
    expect(source).toContain("Use the existing file");
    expect(source).toContain("Upload with this name");
    expect(source).not.toContain("replaceVersion");
    expect(fs.readFileSync(path.join(dir, "components", "routes", "crud", "dynamic-form.tsx"), "utf-8")).toContain("<PickerUpload");
  });
});
