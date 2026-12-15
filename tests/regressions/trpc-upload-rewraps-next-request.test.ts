import fs from "fs";
import os from "os";
import path from "path";

import { generateStorage } from "../../src/steps/generate-storage";
import writeTrpcRouteHandler from "../../templates/trpc/server/route-handler";
import { fakeVercelBlob } from "../helpers/fake-vercel-blob";
import { loadGeneratedModule } from "../helpers/generated-module";

// Regression: the tRPC route handler handed the bounded upload body on with new Request(req, { body }).
// Next.js passes route handlers a request that isn't undici's own Request object, so copying it
// threw "Cannot read private member #state" and every tRPC upload answered 500 in a real panel.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-trpc-next-request-"));
generateStorage({ provider: "vercel-blob", access: "private" }, "trpc", dir);
fs.mkdirSync(path.join(dir, "app", "api", "trpc", "[trpc]"), { recursive: true });
fs.writeFileSync(path.join(dir, "app", "api", "trpc", "[trpc]", "route.ts"), writeTrpcRouteHandler().toString());
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

// Like Next's request: its properties and methods work, but it isn't undici's Request object.
function nextLikeRequest(request: Request): Request {
  return new Proxy(request, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

test("a tRPC upload sent as a Next.js request reaches tRPC with its form intact", async () => {
  const handled: Request[] = [];
  const route = loadGeneratedModule(dir, "app/api/trpc/[trpc]/route.ts", {
    "@trpc/server/adapters/fetch": { fetchRequestHandler: async ({ req }: { req: Request }) => (handled.push(req), new Response("{}")) },
    "@/server/trpc/root": { appRouter: {} },
    "@/server/trpc/init": { createTRPCContext: () => ({}) },
    "@vercel/blob": fakeVercelBlob().sdk,
  });
  const form = new FormData();
  form.append("file", new File(["hello"], "a.txt"));
  form.append("folderId", "docs/");

  const response: Response = await route.POST(nextLikeRequest(new Request("http://panel/api/trpc/drive.upload", { method: "POST", body: form })));

  expect(response.status).toBe(200);
  expect(handled).toHaveLength(1);
  expect(handled[0].method).toBe("POST");
  expect(handled[0].url).toBe("http://panel/api/trpc/drive.upload");
  expect(await ((await handled[0].formData()).get("file") as File).text()).toBe("hello");
});
