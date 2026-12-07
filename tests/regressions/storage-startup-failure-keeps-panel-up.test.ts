import fs from "fs";
import os from "os";
import path from "path";

import writeInstrumentation from "../../templates/config/instrumentation";
import { loadGeneratedModule } from "../helpers/generated-module";

// Regression: instrumentation.ts awaited ensureBucketReady() unguarded, so an unreachable or
// misconfigured store made the panel's startup hook throw, taking sign-in and the CRUD pages down
// with it. A storage failure at startup must be logged and leave the panel running; Drive reports
// the storage error itself.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-instrumentation-"));
fs.writeFileSync(path.join(dir, "instrumentation.ts"), writeInstrumentation().toString());
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

test("register() resolves when the store can't be prepared, and logs why", async () => {
  const failure = new Error("connect ECONNREFUSED 127.0.0.1:9000");
  const { register } = loadGeneratedModule(dir, "instrumentation.ts", {
    "./lib/storage": { ensureBucketReady: () => Promise.reject(failure) },
  });
  const errors = jest.spyOn(console, "error").mockImplementation(() => {});
  const runtime = process.env.NEXT_RUNTIME;
  process.env.NEXT_RUNTIME = "nodejs";
  try {
    await expect(register()).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("storage"), failure);
  } finally {
    process.env.NEXT_RUNTIME = runtime;
    errors.mockRestore();
  }
});
