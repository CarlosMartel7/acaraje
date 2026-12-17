import fs from "fs";
import os from "os";
import path from "path";

import { generateComponents } from "../src/steps/generate-components";
import { writeLog } from "./logger";

const COMPONENT_PATHS = [
  "connection-badge.tsx",
  "sidebar.tsx",
  "topbar.tsx",

  "providers/query-provider.tsx",
  "routes/crud/[model]/[[api-calls]].tsx",
  "routes/crud/[model]/duplicate-modal.tsx",
  "routes/crud/[model]/index.tsx",
  "routes/dashboard/[[api-calls]].tsx",
  "routes/dashboard/index.tsx",
  "routes/dashboard/models.tsx",
  "routes/dashboard/stat-cards.tsx",
  "routes/drive/[[api-calls]].tsx",
  "routes/drive/files-to-upload.tsx",
  "routes/drive/folder-tree.tsx",
  "routes/drive/index.tsx",
  "routes/drive/select-drive.tsx",
  "routes/drive/storage-error.tsx",
  "routes/drive/target-folder.tsx",
  "routes/drive/view/[[api-calls]].tsx",
  "routes/drive/view/folder-breadcrumbs.tsx",
  "routes/drive/view/folder-contents-table.tsx",
  "routes/drive/view/index.tsx",
  "routes/login/login-form.tsx",
  "routes/relations/[[api-calls]].tsx",
  "routes/relations/index.tsx",
  "routes/relations/relation-model-card.tsx",
  "routes/relations/relations-constants.ts",
  "routes/schemas/[[api-calls]].tsx",
  "routes/schemas/enums.tsx",
  "routes/schemas/index.tsx",
  "routes/schemas/models.tsx",
  "routes/schemas/viewer.tsx",
  "routes/seeder/[[api-calls]].tsx",
  "routes/seeder/config-panel.tsx",
  "routes/seeder/index.tsx",
  "routes/skeletons.tsx",
  "ui/button.tsx",
  "ui/card.tsx",
  "ui/checkbox.tsx",
  "ui/input.tsx",
  "ui/select.tsx",
  "ui/skeleton.tsx",
  "ui/table.tsx",
  "ui/tabs.tsx",
  "ui/textarea.tsx",
  "ui/toast.tsx",
  "ui/tooltip.tsx",
];

function componentPath(outDir: string, relative: string) {
  return path.join(outDir, "components", relative);
}

function libPath(outDir: string, relative: string) {
  return path.join(outDir, "lib", relative);
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-generate-components-"));
generateComponents("Acaraje", "rest", outDir);

const files = Object.fromEntries(
  COMPONENT_PATHS.map((relative) => [relative, fs.readFileSync(componentPath(outDir, relative), "utf-8")]),
) as Record<string, string>;

const libUtils = fs.readFileSync(libPath(outDir, "utils.ts"), "utf-8");
const libAcarajeRoutes = fs.readFileSync(libPath(outDir, "acaraje-routes.ts"), "utf-8");

writeLog("generate-components", { outDir, files, libUtils, libAcarajeRoutes }, { output: outDir });

afterAll(() => {
  fs.rmSync(outDir, { recursive: true, force: true });
});

test("writes every component file under components/, mirroring templates/components/ 1:1", () => {
  for (const relative of COMPONENT_PATHS) {
    expect(fs.existsSync(componentPath(outDir, relative))).toBe(true);
  }
});

test("connection-badge.tsx and sidebar.tsx render real content", () => {
  expect(files["connection-badge.tsx"]).toContain("export function ConnectionBadge()");
  expect(files["connection-badge.tsx"]).toMatch(/^"use client";/);
  expect(files["sidebar.tsx"]).toContain("export function Sidebar(");
  expect(files["sidebar.tsx"]).toMatch(/from "@\/lib\/acaraje-routes"/);
});

test("topbar.tsx renders the breadcrumb, refresh and sign-out controls", () => {
  const topbar = files["topbar.tsx"];
  expect(topbar.startsWith('"use client";')).toBe(true);
  expect(topbar).toContain("export function Topbar(");
  expect(topbar).toMatch(/from "@\/lib\/acaraje-routes"/);
  expect(topbar).toContain('aria-label="Breadcrumb"');
  expect(topbar).toContain("invalidateQueries()");
  expect(topbar).toContain('fetch("/api/auth/logout", { method: "POST" })');
});

test("sidebar keeps the collapsible CRUD model list and Drive Upload/View sub-pages", () => {
  const sidebar = files["sidebar.tsx"];
  expect(sidebar).toContain("function NavGroup(");
  expect(sidebar).toMatch(/acarajePath\(`\/crud\/\$\{model\}`\)/);
  expect(sidebar).toContain('acarajePath("/drive/view")');
  expect(sidebar).toContain("aria-expanded={open}");
});

test("sidebar lists DATA before SCHEMA, with Overview under SCHEMA and an Audit group of Logs and Triggers", () => {
  const sidebar = files["sidebar.tsx"];
  const data = sidebar.indexOf(">DATA<");
  const schema = sidebar.indexOf(">SCHEMA<");
  expect(data).toBeGreaterThan(-1);
  expect(schema).toBeGreaterThan(data);
  expect(sidebar.indexOf('label="Overview"')).toBeGreaterThan(schema);
  const audit = sidebar.indexOf('<NavGroup paths={[auditLogsHref, auditTriggersHref]} label="Audit"');
  expect(audit).toBeGreaterThan(data);
  expect(audit).toBeLessThan(schema);
  expect(sidebar).toMatch(/<SubLink\s+href=\{auditLogsHref\}\s+label="Logs"/);
  expect(sidebar).toMatch(/<SubLink\s+href=\{auditTriggersHref\}\s+label="Triggers"/);
});

test("the Drive page confirms uploads and links its Target folder card to Drive View", () => {
  expect(files["routes/drive/files-to-upload.tsx"]).toContain('"Confirm Upload"');
  const targetFolder = files["routes/drive/target-folder.tsx"];
  expect(targetFolder).toContain('<Link href={acarajePath("/drive/view")}>');
  expect(targetFolder).toMatch(/from "@\/lib\/acaraje-routes"/);
});

test("ui/textarea.tsx is the styled form textarea, and forms and SQL editors use it instead of a bare <textarea>", () => {
  expect(files["ui/textarea.tsx"]).toContain("const Textarea = React.forwardRef<HTMLTextAreaElement");
  expect(files["ui/textarea.tsx"]).toContain("focus:ring-primary/20");
  for (const file of ["routes/crud/dynamic-form.tsx", "routes/triggers/editor.tsx", "routes/views/editor.tsx"]) {
    const source = fs.readFileSync(componentPath(outDir, file), "utf-8");
    expect(source).toMatch(/from "@\/components\/ui\/textarea"/);
    expect(source).not.toContain("<textarea");
  }
});

test("a table's Database metadata card starts collapsed", () => {
  const metadata = fs.readFileSync(componentPath(outDir, "routes/schemas/metadata.tsx"), "utf-8");
  expect(metadata).toContain("const [open, setOpen] = useState(false);");
  expect(metadata).toContain("aria-expanded={open}");
  expect(metadata).toContain("{open && (");
});

test("sidebar shows live model/relation counts and an honest database status", () => {
  const sidebar = files["sidebar.tsx"];
  expect(sidebar).toMatch(/from "@\/query\/hooks\/use-relations"/);
  expect(sidebar).toMatch(/from "@\/query\/hooks\/use-stats"/);
  expect(sidebar).toContain("count={schemaData?.models?.length}");
  expect(sidebar).toContain("count={relationsData?.relations?.length}");
  expect(sidebar).toContain('"Database unreachable"');
  // Sign-out moved to the top bar; the sidebar no longer takes the session user.
  expect(sidebar).not.toContain("/api/auth/logout");
  expect(sidebar).toContain("export function Sidebar()");
});

test("writes lib/utils.ts and lib/acaraje-routes.ts, which most components import", () => {
  expect(libUtils).toContain("export function cn(");
  expect(libUtils).toContain("export function getFieldTypeColor(");
  expect(libAcarajeRoutes).toContain('export const ACARAJE_BASE = "/acaraje" as const;');
  expect(libAcarajeRoutes).toContain("export function acarajePath(");
});

test("acaraje-routes.ts's base path matches the sanitized panel name, not a hardcoded 'acaraje'", () => {
  // Regression pin: ACARAJE_BASE used to be hardcoded to "/acaraje" regardless of the panel name,
  // so a custom name broke every in-app link (they'd point at a route that was never generated).
  const customOutDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-generate-components-custom-"));
  try {
    generateComponents("My Cool Panel!", "rest", customOutDir);
    const routes = fs.readFileSync(libPath(customOutDir, "acaraje-routes.ts"), "utf-8");
    expect(routes).toContain('export const ACARAJE_BASE = "/my-cool-panel" as const;');
  } finally {
    fs.rmSync(customOutDir, { recursive: true, force: true });
  }
});

test("writes real rendered content, not a write function's own JS source", () => {
  // Regression pin: generateComponents once stored the write *functions* in its map and called
  // .toString() on them directly instead of invoking them first, which silently wrote out each
  // function's own bundled source (e.g. "()=>import_ts_poet.code`...`") instead of its rendered
  // output. Arrow functions are legitimate content in real component logic, so this checks for
  // the bundler-specific artifact and the tell-tale unrendered-arrow-at-the-very-start shape,
  // not "=>" generally.
  for (const content of Object.values(files)) {
    expect(content).not.toContain("import_ts_poet");
    expect(content).not.toMatch(/^\(\)\s*=>/);
  }
});

test("leading directives (// @ts-nocheck, \"use client\";) land before imports, in original order", () => {
  expect(files["ui/button.tsx"]).toMatch(/^\/\/ @ts-nocheck\nimport /);
  expect(files["ui/tabs.tsx"]).toMatch(/^\/\/ @ts-nocheck\n"use client";\nimport /);
  expect(files["providers/query-provider.tsx"]).toMatch(/^"use client";\nimport /);
});

test("ui components import their real dependencies (radix, cva, cn)", () => {
  expect(files["ui/button.tsx"]).toContain("buttonVariants");
  expect(files["ui/button.tsx"]).toMatch(/from "@radix-ui\/react-slot"/);
  expect(files["ui/button.tsx"]).toMatch(/from "class-variance-authority"/);
  expect(files["ui/tabs.tsx"]).toMatch(/from "@radix-ui\/react-tabs"/);
  expect(files["ui/tooltip.tsx"]).toMatch(/from "@radix-ui\/react-tooltip"/);
  expect(files["ui/tooltip.tsx"]).toMatch(/^"use client";\nimport /);
});

test("the record table wires duplication: the shared policy, the duplicate hook, the Tooltip and the Edit before modal", () => {
  const calls = files["routes/crud/[model]/[[api-calls]].tsx"];
  expect(calls).toMatch(/useCrudDuplicate[^;]*from "@\/query\/hooks\/use-crud"/);
  expect(calls).toMatch(/planDuplication[^;]*from "@\/lib\/crud\/duplication"/);

  const table = files["routes/crud/[model]/index.tsx"];
  expect(table).toMatch(/directDuplicationIssues[^;]*from "@\/lib\/crud\/duplication"/);
  expect(table).toMatch(/from "@\/components\/ui\/tooltip"/);
  expect(table).toMatch(/import DuplicateModal from "\.\/duplicate-modal"/);
  expect(table).toContain("Edit before");

  const modal = files["routes/crud/[model]/duplicate-modal.tsx"];
  expect(modal).toMatch(/^"use client";\nimport /);
  expect(modal).toMatch(/buildDuplicatePrefill[^;]*from "@\/lib\/crud\/duplication"/);
});

test("query-provider.tsx wires up TanStack Query's client provider", () => {
  const content = files["providers/query-provider.tsx"];
  expect(content).toMatch(/from "@tanstack\/react-query"/);
  expect(content).toMatch(/from "@\/lib\/query\/client"/);
  expect(content).toContain("QueryClientProvider");
});

test("[[api-calls]] helper components call their matching hook from @/query/hooks", () => {
  expect(files["routes/dashboard/[[api-calls]].tsx"]).toMatch(/from "@\/query\/hooks\/use-stats"/);
  expect(files["routes/relations/[[api-calls]].tsx"]).toMatch(/from "@\/query\/hooks\/use-relations"/);
  expect(files["routes/schemas/[[api-calls]].tsx"]).toMatch(/from "@\/query\/hooks\/use-schemas"/);
});

test("never leaks an unresolved ts-poet import placeholder into the output", () => {
  for (const content of Object.values(files)) {
    expect(content).not.toContain("[object Object]");
  }
});

test("dprint successfully formats every generated file (double-quoted imports, not the raw single-quoted fallback)", () => {
  for (const content of Object.values(files)) {
    expect(content).not.toMatch(/from '/);
  }
});

test("primary-foreground is only ever text on a solid bg-primary fill, never an accent color", () => {
  // Guards the token convention: the accent is --primary; --primary-foreground is the text color
  // drawn on top of a solid primary fill. Using primary-foreground as an accent was the old,
  // inverted scheme.
  const sources = { ...files, "lib/utils.ts": libUtils };
  for (const [relative, content] of Object.entries(sources)) {
    for (const match of content.matchAll(/[\w:\[\]=-]*primary-foreground[\w/]*/g)) {
      const className = match[0];
      const line = content.slice(content.lastIndexOf("\n", match.index) + 1, content.indexOf("\n", match.index));
      expect({ relative, className, ok: /text-primary-foreground$/.test(className) }).toEqual({ relative, className, ok: true });
      expect({ relative, line, ok: /(^|[\s"'])(?:[\w\-[\]=.]+:)*bg-primary(?:\/[5-9]\d)?(?=[\s"'])/.test(line) }).toEqual({ relative, line, ok: true });
    }
  }
});

test("redesigned pages share PageHeader with the Direction F titles", () => {
  const skeletons = files["routes/skeletons.tsx"];
  expect(skeletons).toContain("export function PageHeader(");
  for (const title of ["Schema Explorer", "Relations", "CRUD", "Seeder", "Drive"]) {
    expect(skeletons).toContain(`title="${title}"`);
  }
});

test("seeder banner lists the schema's real dependency order instead of hardcoded model names", () => {
  const seeder = files["routes/seeder/index.tsx"];
  expect(seeder).toMatch(/models\.map\(\((\w+)\) => \1\.name\)\.join\(" → "\)/);
  expect(seeder).not.toMatch(/<strong>(User|Category)<\/strong>/);
});

test("schema viewer links each model to its CRUD table and shows its record count", () => {
  const viewer = files["routes/schemas/viewer.tsx"];
  expect(viewer).toContain("View records");
  expect(viewer).toMatch(/acarajePath\(`\/crud\/\$\{model\.name\}`\)/);
  expect(files["routes/schemas/[[api-calls]].tsx"]).toMatch(/from "@\/query\/hooks\/use-stats"/);
});

test("drive storage card reports the real backend status from the folder query", () => {
  expect(files["routes/drive/select-drive.tsx"]).toContain('"UNREACHABLE"');
  const page = files["routes/drive/index.tsx"];
  expect(page).toMatch(/foldersError\s*\?\s*\(/);
  expect(page).toContain('<SelectDrive value={storageInfo?.driver} status="error" />');
  expect(page).toContain('<SelectDrive value={storageInfo?.driver} status="connected" />');
});

test("select-drive.tsx is a distinct component from target-folder.tsx", () => {
  expect(files["routes/drive/select-drive.tsx"]).not.toBe(files["routes/drive/target-folder.tsx"]);
  expect(files["routes/drive/select-drive.tsx"]).toContain("export function SelectDrive(");
});

// KNOWN BUG (pre-existing in templates/components/routes/drive/view/index.tsx): the relative
// import to the sibling [[api-calls]].tsx file is missing its closing bracket, so it won't
// resolve. This test pins that regression; it'll pass once the source template is fixed.
test("drive/view/index.tsx imports its [[api-calls]] sibling with a resolvable path", () => {
  expect(files["routes/drive/view/index.tsx"]).toMatch(/from "\.\/\[\[api-calls\]\]"/);
});

test("is idempotent — running twice doesn't throw and produces the same output", () => {
  const before = files["ui/button.tsx"];
  expect(() => generateComponents("Acaraje", "rest", outDir)).not.toThrow();
  const after = fs.readFileSync(componentPath(outDir, "ui/button.tsx"), "utf-8");
  expect(after).toBe(before);
});

test("the CRUD table offers Import, enabled only for a model that takes imports, and opens the import dialog", () => {
  const list = fs.readFileSync(componentPath(outDir, "routes/crud/[model]/index.tsx"), "utf-8");
  const dialog = fs.readFileSync(componentPath(outDir, "routes/crud/[model]/import-dialog.tsx"), "utf-8");

  expect(list).toMatch(/import ImportDialog from "\.\/import-dialog"/);
  expect(list).toMatch(/disabled=\{!importInfo\}/);
  expect(list).toMatch(/<ImportDialog\s+info=\{importInfo\}\s+onClose=\{\(\) => setImportOpen\(false\)\}\s+onImported=\{fetchData\}\s*\/>/);
  expect(dialog.startsWith('"use client";')).toBe(true);
  // Confirming sends the preview shown with the file that preview was made from, and a preview
  // answering after a newer request (another file, edited mappings) is dropped.
  expect(dialog).toMatch(/requestImportCommit\(model, file, current, requestId\.current\)/);
  expect(dialog).toMatch(/const file = step\.file;/);
  expect(dialog).toMatch(/setStep\(\{ name: "preview", file: chosen, preview: res\.body, refreshing: false \}\)/);
  expect(dialog).toMatch(/const isLatest = previews\.next\(\);[\s\S]*?await requestImportPreview\([^)]*\);\s+if \(!isLatest\(\)\) \{\s+return;\s+\}/);
  expect(dialog).toMatch(/disabled=\{!action\.enabled \|\| busy\}/);
  expect(dialog).toMatch(/aria-label="Rejected rows"/);
  // A file name is remembered only once its import succeeded, and the warning never disables confirm.
  expect(dialog.indexOf("rememberImportedFile(storage")).toBeGreaterThan(dialog.indexOf("if (res.ok) {"));
  expect(dialog).toMatch(/recentImportWarning\(storage, info\.sessionKey, chosen\.name\)/);
  // It must compile as TSX (React isn't installed here, so it isn't type-checked; see production-build).
  const { transformSync } = require("@swc/core");
  expect(() => transformSync(dialog, { filename: "import-dialog.tsx", jsc: { parser: { syntax: "typescript", tsx: true } } })).not.toThrow();
});
