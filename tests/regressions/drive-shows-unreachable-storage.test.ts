import fs from "fs";
import os from "os";
import path from "path";

import { ApiLayer } from "../../src/shared/api-layer";
import { generateComponents } from "../../src/steps/generate-components";
import { generateQuery } from "../../src/steps/generate-query";
import { anyHostElement, hostElements, renderComponent } from "../helpers/component-harness";
import { loadGeneratedModule } from "../helpers/generated-module";

// Regression: with the storage service down (the Vercel Blob emulator not started), /drive stayed
// on its skeleton and never said why. The folder listing was retried three times, each attempt
// waiting ~10s on the unreachable store, and when it finally failed the page only marked the
// storage card UNREACHABLE: the route's message ("Can't reach the Vercel Blob store ... start it
// with docker compose up -d vercel-blob") was dropped. /drive/view showed "This folder is empty"
// instead. A failed storage read must be reported at once, with the route's message.

const MESSAGE =
  "Can't reach the Vercel Blob store. If you use the local emulator, start it with docker compose up -d vercel-blob (VERCEL_BLOB_API_URL in .env points at it).";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-drive-unreachable-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
generateComponents("Acaraje", "rest", dir);

const failed = (refetch = () => {}) => ({ data: undefined, isLoading: false, isFetched: true, isError: true, error: new Error(MESSAGE), refetch });

function uiStubs(driveHooks: Record<string, unknown>) {
  return {
    "lucide-react": anyHostElement,
    "@/lib/utils": { cn: (...classes: unknown[]) => classes.filter(Boolean).join(" ") },
    "@/lib/notify": { notify: { track: (promise: Promise<unknown>) => promise } },
    "@/components/ui/button": hostElements("Button"),
    "@/components/ui/card": hostElements("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
    "@/components/ui/confirm-dialog": hostElements("ConfirmDialog"),
    "@/components/routes/skeletons": hostElements("DriveUploadHeader", "DriveUploadBodySkeleton", "DriveViewHeader", "DriveViewBodySkeleton"),
    "@/query/hooks/use-drive": {
      useStorageConfig: () => ({ data: { driver: "vercel-blob" } }),
      useDeleteDriveSelection: () => ({ isPending: false, mutateAsync: async () => {} }),
      ...driveHooks,
    },
  };
}

const alertText = (view: ReturnType<typeof renderComponent>) =>
  view.findAll((element) => element.props.role === "alert").map((element) => view.text(element)).join(" ");

test("the Drive page reports the storage error instead of leaving the upload form blank", () => {
  let retried = 0;
  const view = renderComponent(dir, "components/routes/drive/index.tsx", {}, {
    ...uiStubs({ useDriveFolders: () => failed(() => retried++) }),
    "next/navigation": { useSearchParams: () => new URLSearchParams() },
    "@/components/routes/drive/select-drive": hostElements("SelectDrive"),
    "@/components/routes/drive/target-folder": hostElements("TargetFolder"),
    "@/components/routes/drive/files-to-upload": hostElements("FilesToUpload"),
  });

  expect(alertText(view)).toContain(MESSAGE);
  expect(view.findAll((element) => element.type === "DriveUploadBodySkeleton")).toHaveLength(0);

  view.find((element) => element.type === "Button" && view.text(element) === "Try again", "Try again button").props.onClick();
  expect(retried).toBe(1);
});

test("Drive View reports the storage error instead of an empty folder", () => {
  // The harness renders a default export; the page exports DriveFolderBrowser by name.
  const viewDir = path.join(dir, "components/routes/drive/view");
  const page = fs.readFileSync(path.join(viewDir, "index.tsx"), "utf-8");
  fs.writeFileSync(path.join(viewDir, "render-entry.tsx"), page + "\nexport default DriveFolderBrowser;\n");
  const view = renderComponent(dir, "components/routes/drive/view/render-entry.tsx", {}, {
    ...uiStubs({ useDriveContents: () => failed() }),
    "./folder-contents-table": hostElements("FolderContentsTable"),
    "./folder-breadcrumbs": { ...hostElements("DriveFolderBreadcrumbs"), parseFolderBreadcrumb: () => [] },
  });

  expect(alertText(view)).toContain(MESSAGE);
  expect(view.text()).not.toContain("This folder is empty");
});

describe.each(["rest", "trpc"] as ApiLayer[])("the %s Drive hooks", (api) => {
  const hooksDir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-drive-hooks-${api}-`));
  afterAll(() => fs.rmSync(hooksDir, { recursive: true, force: true }));
  generateQuery(api, hooksDir);

  const options: Record<string, any>[] = [];
  const queryOptions = (_input?: unknown, extra: Record<string, unknown> = {}) => ({ queryKey: ["drive"], ...extra });
  const procedure = { queryOptions, queryFilter: () => ({}), mutationOptions: (extra: unknown) => extra };
  const hooks = loadGeneratedModule(hooksDir, "query/hooks/use-drive.ts", {
    "@tanstack/react-query": {
      useQuery: (given: Record<string, unknown>) => options.push(given),
      useMutation: () => ({}),
      useQueryClient: () => ({}),
    },
    "@/lib/trpc/client": {
      useTRPC: () => ({ drive: new Proxy({}, { get: () => procedure }) }),
      useTRPCClient: () => ({}),
    },
    "@/lib/query/api": { apiGet: async () => ({}), apiMutate: async () => ({}) },
    "@/lib/query/keys": { queryKeys: { drive: { storageConfig: ["s"], folders: ["f"], contents: (prefix: string) => ["c", prefix] } } },
  });

  test.each(["useDriveFolders", "useDriveContents"])("%s reports a failed read at once, without retrying it", (name) => {
    options.length = 0;
    hooks[name]("");
    expect(options).toHaveLength(1);
    expect(options[0].retry).toBe(false);
  });
});
