import fs from "fs";
import path from "path";

import * as compose from "../../templates/config/docker-compose.yml";

// Regression (PR #23 audit, finding 7): generated Compose pinned the emulator image by digest, but
// the end-to-end store-switch check launched its second emulator by version tag only, so a passing
// run could depend on a different image from the one users get. Every launch must use the one
// pinned reference.

const PINNED = /^ghcr\.io\/payloadcms\/vercel-blob-emulator:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/;
const ANY_IMAGE_REF = /ghcr\.io\/payloadcms\/vercel-blob-emulator:[\w.@:]+/g;
const image = (compose as Record<string, unknown>).VERCEL_BLOB_EMULATOR_IMAGE as string;

test("the compose template exports one digest-pinned emulator image", () => {
  expect(image).toMatch(PINNED);
  expect(String(compose.writeDockerCompose("postgresql", "vercel-blob"))).toContain(`image: ${image}\n`);
});

test("the store-switch check launches its second emulator from the shared pinned image", () => {
  const e2e = fs.readFileSync(path.join(__dirname, "..", "vercel-blob-e2e", "vercel-blob-e2e.test.ts"), "utf-8");
  const launch = e2e.split("\n").find((line) => line.includes('"docker", ["run"'));
  expect(launch).toContain("VERCEL_BLOB_EMULATOR_IMAGE");
  // No image reference of its own: a tag written here could drift from the pinned one.
  expect(e2e.match(ANY_IMAGE_REF) ?? []).toEqual([]);
});

test("the README's docker run uses the same pinned image", () => {
  const readme = fs.readFileSync(path.join(__dirname, "..", "..", "README.md"), "utf-8");
  expect(readme.match(ANY_IMAGE_REF)).toEqual([image]);
});
