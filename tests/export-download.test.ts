/**
 * The browser side of an export (lib/export/download.ts), loaded from a freshly generated app with
 * fetch, document and URL replaced by recording fakes.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { loadGeneratedModule } from "./helpers/generated-module";

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-export-download-"));
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));

const schema = prismaParser(path.join(__dirname, "sampleDBs", "schema.prisma"));
generateCRUD(schema, "prisma", "rest", appDir);
const download = loadGeneratedModule(appDir, "lib/export/download.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });

const LIST = {
  filters: {
    type: "group",
    combinator: "and",
    children: [
      { field: "name", operator: "contains", value: "ann" },
      // Still waiting for a value: the list doesn't send it, so neither does the export.
      { field: "email", operator: "contains", value: "" },
    ],
  },
  search: "x",
  sortField: "name",
  sortOrder: "asc",
};
const CHOICE = { format: "csv", columns: "all", uuidSuffix: false };

type Fakes = { requests: { url: string; init: any }[]; clicks: { href: string; download: string }[]; revoked: string[] };

const saved = { fetch: globalThis.fetch, document: (globalThis as any).document, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
afterEach(() => {
  globalThis.fetch = saved.fetch;
  (globalThis as any).document = saved.document;
  URL.createObjectURL = saved.create;
  URL.revokeObjectURL = saved.revoke;
});

/** Replaces fetch (answering 'response'), document and URL for one test; restored after it. */
function installFakes(response: Response): Fakes {
  const fakes: Fakes = { requests: [], clicks: [], revoked: [] };
  globalThis.fetch = (async (url: string, init: any) => (fakes.requests.push({ url, init }), response)) as any;
  (globalThis as any).document = {
    body: { appendChild: () => {} },
    createElement: () => {
      const link: any = { remove: () => {} };
      link.click = () => fakes.clicks.push({ href: link.href, download: link.download });
      return link;
    },
  };
  URL.createObjectURL = () => "blob:export";
  URL.revokeObjectURL = (url: string) => void fakes.revoked.push(url);
  return fakes;
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test("a view's export goes to the view export route, named after the view", async () => {
  const fakes = installFakes(new Response(JSON.stringify({ matching: 1, limit: 10 }), { status: 200 }));
  const target = download.viewExportTarget({ id: "public/Active%20Users", name: "Active Users" });
  expect(target).toEqual({ endpoint: "/api/views/export?view=public%2FActive%2520Users", name: "Active Users" });
  await download.previewExport(target, LIST, CHOICE);
  expect(fakes.requests[0].url).toBe("/api/views/export?view=public%2FActive%2520Users");
});

test("previews with the list's completed filters, search and sort", async () => {
  const fakes = installFakes(new Response(JSON.stringify({ matching: 3, limit: 10 }), { status: 200 }));

  expect(await download.previewExport(download.modelExportTarget("Order Item"), LIST, CHOICE)).toEqual({ matching: 3, limit: 10 });
  expect(fakes.requests).toHaveLength(1);
  expect(fakes.requests[0].url).toBe("/api/export/Order%20Item");
  expect(fakes.requests[0].init.method).toBe("POST");
  expect(JSON.parse(fakes.requests[0].init.body)).toEqual({
    format: "csv",
    columns: "all",
    uuidSuffix: false,
    preview: true,
    filters: { type: "group", combinator: "and", children: [{ field: "name", operator: "contains", value: "ann" }] },
    search: "x",
    sortField: "name",
    sortOrder: "asc",
  });
});

test("sends the table's shown columns, in order, for visible columns only", async () => {
  const list = { ...LIST, columns: ["price", "name"] };
  const bodies: any[] = [];
  for (const columns of ["visible", "all"]) {
    const fakes = installFakes(new Response(JSON.stringify({ matching: 1, limit: 10 }), { status: 200 }));
    await download.previewExport(download.modelExportTarget("Product"), list, { ...CHOICE, columns });
    bodies.push(JSON.parse(fakes.requests[0].init.body));
  }
  expect(bodies[0]).toMatchObject({ columns: "visible", columnKeys: ["price", "name"] });
  expect(bodies[1].columns).toBe("all");
  expect("columnKeys" in bodies[1]).toBe(false);
});

test("downloads the whole file under the server's filename and reports its row count", async () => {
  const fakes = installFakes(
    new Response("id\r\n1\r\n", {
      status: 200,
      headers: { "Content-Disposition": 'attachment; filename="User-2026-12-04.csv"', "X-Export-Row-Count": "1" },
    }),
  );

  const result = await download.downloadExport(download.modelExportTarget("User"), LIST, CHOICE);

  expect(result).toEqual({ rows: 1, filename: "User-2026-12-04.csv" });
  expect(JSON.parse(fakes.requests[0].init.body).preview).toBe(false);
  expect(fakes.clicks).toEqual([{ href: "blob:export", download: "User-2026-12-04.csv" }]);
  jest.runAllTimers();
  expect(fakes.revoked).toEqual(["blob:export"]);
});

test("a refusal throws the route's message, code and details, and downloads nothing", async () => {
  const fakes = installFakes(
    new Response(JSON.stringify({ error: 'A value in column "bio" is too long', code: "cell-too-large", details: { column: "bio", row: 3 } }), {
      status: 422,
    }),
  );

  await expect(download.downloadExport(download.modelExportTarget("User"), LIST, { ...CHOICE, format: "xlsx" })).rejects.toMatchObject({
    name: "ExportRequestError",
    message: 'A value in column "bio" is too long',
    code: "cell-too-large",
    details: { column: "bio", row: 3 },
  });
  expect(fakes.clicks).toHaveLength(0);
});

test("a failure without a JSON body still reports something", async () => {
  installFakes(new Response("<html>gateway timeout</html>", { status: 504, statusText: "Gateway Timeout" }));

  await expect(download.downloadExport(download.modelExportTarget("User"), LIST, CHOICE)).rejects.toMatchObject({ message: "Gateway Timeout", code: "failed" });
});
