/**
 * A panel generated before Saved Table Presets keeps its Export dialog after `acaraje update-schema`:
 * the update rewrites lib/export/download.ts but never the components. That dialog calls
 * previewExport(model, list, choice) and downloadExport(model, list, choice) with the model's name,
 * and its list carries no shown columns. When the helpers took only an export target, that call
 * reached no endpoint (fetch(undefined)) and no longer compiled, so Export broke on existing panels.
 *
 * The panel here is updated by the real update-schema, then the regenerated helper is compiled and
 * called exactly as that dialog calls it.
 */
import fs from "fs";
import path from "path";

import { cleanupProjects, generatedProject, sampleSchema, writeSchema } from "../helpers/generated-project";
import { loadGeneratedModule } from "../helpers/generated-module";
import { runCommand } from "../helpers/run-command";
import { typeCheckPanel } from "../helpers/type-check";

// Only the commands update-schema runs in the project (database check, `prisma generate`) are
// stubbed to succeed, as in tests/export-generated-panel.test.ts.
jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execSync: jest.fn(),
  spawnSync: jest.fn(() => ({ status: 0, stdout: "", stderr: "" })),
}));
jest.setTimeout(120000);

afterAll(cleanupProjects);

// The Export dialog's calls before presets (templates/components/routes/crud/[model]/export-dialog.tsx
// on develop at 66fba6d): the model's name, a list without shown columns, the user's choice.
const DIALOG_BEFORE_PRESETS = `import { downloadExport, previewExport, type ExportChoice, type ExportListState } from "@/lib/export/download";

export async function exportAsTheDialogDid(model: string, list: ExportListState, choice: ExportChoice) {
  const { matching, limit } = await previewExport(model, list, choice);
  const { rows } = await downloadExport(model, list, choice);
  return { matching, limit, rows };
}
`;

const LIST = { filters: { type: "group", combinator: "and", children: [] }, search: "", sortField: "", sortOrder: "desc" };
const CHOICE = { format: "csv", columns: "visible", uuidSuffix: true };

test("an Export dialog from before presets still previews and downloads after update-schema", async () => {
  const dir = generatedProject({ orm: "pure-sql", api: "rest" });
  writeSchema(dir, "pure-sql", sampleSchema("pure-sql").concat('\nCREATE TABLE "Shipment" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "weight" REAL NOT NULL\n);\n'));
  fs.writeFileSync(path.join(dir, "dry-run.txt"), "");
  const run = await runCommand("update-schema", dir, { confirms: [true] });
  expect(run.exitCodes).toEqual([]);

  // It compiles against the regenerated helper.
  fs.writeFileSync(path.join(dir, "lib", "export", "dialog-before-presets.ts"), DIALOG_BEFORE_PRESETS);
  expect(typeCheckPanel(dir)).toBe("");
  fs.rmSync(path.join(dir, "lib", "export", "dialog-before-presets.ts"));

  // And reaches the model's export route, naming the file after the model when the server doesn't.
  const download = loadGeneratedModule(dir, "lib/export/download.ts");
  const requests: { url: string; body: any }[] = [];
  const saved = { fetch: globalThis.fetch, document: (globalThis as any).document, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  const clicks: string[] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    requests.push({ url, body });
    return body.preview ? new Response(JSON.stringify({ matching: 1, limit: 10 }), { status: 200 }) : new Response("id,weight\r\n1,2.5\r\n", { status: 200 });
  }) as any;
  (globalThis as any).document = {
    body: { appendChild: () => {} },
    createElement: () => {
      const link: any = { remove: () => {} };
      link.click = () => clicks.push(link.download);
      return link;
    },
  };
  URL.createObjectURL = () => "blob:export";
  URL.revokeObjectURL = () => {};
  jest.useFakeTimers();
  try {
    expect(await download.previewExport("Shipment", LIST, CHOICE)).toEqual({ matching: 1, limit: 10 });
    expect(await download.downloadExport("Shipment", LIST, CHOICE)).toEqual({ rows: 0, filename: "Shipment.csv" });
  } finally {
    jest.useRealTimers();
    globalThis.fetch = saved.fetch;
    (globalThis as any).document = saved.document;
    URL.createObjectURL = saved.create;
    URL.revokeObjectURL = saved.revoke;
  }
  expect(requests.map((request) => request.url)).toEqual(["/api/export/Shipment", "/api/export/Shipment"]);
  // "visible" without shown columns: the model's default visible columns, as before.
  expect(requests[1].body).not.toHaveProperty("columnKeys");
  expect(clicks).toEqual(["Shipment.csv"]);
});
