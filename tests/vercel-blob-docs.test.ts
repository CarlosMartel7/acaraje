import fs from "fs";
import path from "path";

import { writeDockerCompose } from "../templates/config/docker-compose.yml";
import { writeEnvFile } from "../templates/config/.env";

// The README's Vercel Blob setup must match what a generated panel actually gets, so following it
// from a fresh panel works: the emulator's .env lines, its image, port and volume.

const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf-8");
const env = String(writeEnvFile("postgresql", { provider: "vercel-blob", docker: true }, "admin", "password", "secret"));
const compose = String(writeDockerCompose("postgresql", "vercel-blob"));

test("the documented emulator .env lines are the ones the panel is generated with", () => {
  for (const line of ["BLOB_READ_WRITE_TOKEN=vercel_blob_rw_emulator_local", "VERCEL_BLOB_API_URL=http://localhost:3100/api/blob"]) {
    expect(env).toContain(line);
    expect(readme).toContain(line);
  }
});

test("the documented docker run uses the image, port and volume of the generated compose service", () => {
  const image = compose.match(/image: (ghcr\.io\/payloadcms\/vercel-blob-emulator:[\w.]+)@sha256:/)?.[1];
  expect(image).toBeDefined();
  expect(readme).toContain(`-v vercel_blob_data:/data ${image}`);
  expect(compose).toContain('"127.0.0.1:3100:3000"');
  expect(readme).toContain("-p 127.0.0.1:3100:3000 -e EMULATOR_BASE_URL=http://localhost:3100");
  expect(compose).toContain("vercel_blob_data:/data");
});

test("the documented switch to a hosted store matches the generated .env's own instructions", () => {
  expect(env).toContain("delete the\n# VERCEL_BLOB_API_URL line, set your store's read-write token here, and restart the panel.");
  expect(readme).toContain("1. Delete the `VERCEL_BLOB_API_URL` line.");
  expect(readme).toContain("3. Restart the panel");
});
