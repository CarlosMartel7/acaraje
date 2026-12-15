/**
 * Toast in generated panels, for every API layer and ORM: one Base UI Toaster replaces Sonner, every
 * scoped action entry point reports through lib/notify.ts, and the responses the toasts summarize
 * carry the counts they report. lib/notify.ts's own rules run in tests/toast-notify.test.ts; the
 * generated client code is compiled for real by `npm run test:build`.
 */
import fs from "fs";
import path from "path";

import { generateComponents } from "../src/steps/generate-components";
import { generateConfigFiles } from "../src/steps/generate-config-files";
import { generateFrontEnd } from "../src/steps/generate-front-end";
import { generateQuery } from "../src/steps/generate-query";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { generateStorage } from "../src/steps/generate-storage";
import { ApiLayer } from "../src/shared/api-layer";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";

afterAll(cleanupProjects);

type Orm = "prisma" | "pure-sql";

function panel(orm: Orm, api: ApiLayer): string {
  const dir = generatedProject({ orm, api });
  generateStorage({ provider: "minio" }, api, dir);
  generateRestOfApi(api, dir);
  generateComponents("Acaraje", api, dir);
  generateFrontEnd("Acaraje", dir);
  generateQuery(api, dir);
  generateConfigFiles("Acaraje", orm === "prisma" ? "postgresql" : "sqlite", "minio", false, "admin", "password", api, dir);
  return dir;
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules") return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(tsx?|json|css|js)$/.test(entry.name) ? [full] : [];
  });
}

// The flows that start each action in scope; each reports its own outcome.
const ACTION_ENTRY_POINTS = [
  "components/routes/crud/[model]/index.tsx", // copy a cell value
  "components/routes/crud/[model]/[[api-calls]].tsx", // delete one, selected, all
  "components/routes/crud/[model]/new/[[api-calls]].tsx", // create
  "components/routes/crud/[model]/edit/[[api-calls]].tsx", // edit
  "components/routes/drive/[[api-calls]].tsx", // create folder, delete folder from the tree
  "components/routes/drive/view/[[api-calls]].tsx", // delete selected items
  "components/routes/drive/files-to-upload.tsx", // upload one or more files
  "components/routes/seeder/[[api-calls]].tsx", // seed one model, seed all
  "components/routes/seeder/config-panel.tsx", // save generation rules
  "components/topbar.tsx", // failed sign-out
];

describe.each([
  ["prisma", "rest"],
  ["prisma", "trpc"],
  ["pure-sql", "rest"],
  ["pure-sql", "trpc"],
] as [Orm, ApiLayer][])("generated panel (%s + %s)", (orm, api) => {
  const dir = panel(orm, api);
  const read = (file: string) => fs.readFileSync(path.join(dir, file), "utf-8");

  test("mounts exactly one Base UI Toaster, in the root layout", () => {
    const layout = read("app/layout.tsx");
    expect(layout).toContain('import { Toaster } from "@/components/ui/toast";');
    expect(layout.match(/<Toaster \/>/g)).toHaveLength(1);

    const toaster = read("components/ui/toast.tsx");
    expect(toaster).toContain('from "@base-ui/react/toast"');
    expect(toaster.match(/<Toast\.Provider /g)).toHaveLength(1);
    expect(toaster).toContain("toastManager={toastManager} limit={TOAST_LIMIT}");

    const mounts = sourceFiles(dir).filter((file) => /<Toaster\b/.test(fs.readFileSync(file, "utf-8")));
    expect(mounts.map((file) => path.relative(dir, file))).toEqual([path.join("app", "layout.tsx")]);
  });

  test("nothing depends on Sonner any more", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.dependencies["@base-ui/react"]).toBeDefined();
    expect(pkg.dependencies.sonner).toBeUndefined();
    expect(pkg.dependencies["@radix-ui/react-toast"]).toBeUndefined();

    const users = sourceFiles(dir).filter((file) => fs.readFileSync(file, "utf-8").includes("sonner"));
    expect(users).toEqual([]);
  });

  test("every scoped action reports through lib/notify.ts", () => {
    for (const file of ACTION_ENTRY_POINTS) {
      expect({ file, imports: read(file).includes('from "@/lib/notify"') }).toEqual({ file, imports: true });
    }
  });

  test("API hooks run requests and update the cache, but never notify", () => {
    for (const file of sourceFiles(path.join(dir, "query"))) {
      expect({ file, notifies: fs.readFileSync(file, "utf-8").includes("@/lib/notify") }).toEqual({ file, notifies: false });
    }
  });

  test("bulk deletes return the confirmed count their toast reports", () => {
    const routes =
      api === "rest" ? read("app/api/crud/User/route.ts") : read("server/trpc/routers/crud/models/User.ts");
    // Delete selected and delete all.
    expect(routes.match(/deleted: /g)?.length).toBeGreaterThanOrEqual(2);
  });

  test("Drive deletes refresh what remains even when they fail partway", () => {
    const hooks = read("query/hooks/use-drive.ts");
    for (const hook of ["useDeleteDriveFolder", "useDeleteDriveSelection"]) {
      const body = hooks.slice(hooks.indexOf(`export function ${hook}(`)).split("\nexport function ")[0];
      expect(body).toContain("onSettled: ");
    }
  });

  test("the Loading shrimp sweeps orange over gray, and holds still under reduced motion", () => {
    const toaster = read("components/ui/toast.tsx");
    expect(toaster).toContain('import { CircleCheck, CircleX, Shrimp, TriangleAlert, X } from "lucide-react";');
    expect(toaster).toContain("animate-shrimp-sweep text-primary motion-reduce:animate-none");
    expect(read("tailwind.config.js")).toContain('"shrimp-sweep": "shrimp-sweep 1.6s ease-in-out infinite"');
  });

  test("sign-out redirects only once the session has ended", () => {
    const topbar = read("components/topbar.tsx");
    const signOut = topbar.slice(topbar.indexOf("const signOut"), topbar.indexOf("router.refresh();"));
    expect(signOut.indexOf("if (!res.ok)")).toBeGreaterThan(-1);
    expect(signOut.indexOf("notify.error")).toBeLessThan(signOut.indexOf('router.replace("/login")'));
  });
});
