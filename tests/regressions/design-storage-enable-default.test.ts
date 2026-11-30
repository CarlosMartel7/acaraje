import { validateDesignConfig } from "../../src/shared/design-config";

// Regression for the PR #11 audit: the README lists `true` as the default for STORAGE.enable,
// but a STORAGE section that set only its provider (and omitted `enable`) failed validation.
// The default only applied when the whole section was omitted. An explicit `false` must still be
// rejected, since every generated panel currently ships storage.

const DATABASE = { config: { orm: "prisma" } };

test("a STORAGE section without `enable` defaults it to true", () => {
  const result = validateDesignConfig({ DATABASE, STORAGE: { config: { provider: "gcs" } } });
  expect(result).toEqual({
    ok: true,
    config: expect.objectContaining({ STORAGE: { enable: true, config: { provider: "gcs" } } }),
  });
});

test("an empty STORAGE section takes both defaults", () => {
  const result = validateDesignConfig({ DATABASE, STORAGE: {} });
  expect(result.ok && result.config.STORAGE).toEqual({ enable: true, config: { provider: "minio" } });
});

test("an explicit `enable: false` is still rejected", () => {
  expect(validateDesignConfig({ DATABASE, STORAGE: { enable: false, config: { provider: "gcs" } } })).toEqual({
    ok: false,
    issues: ["STORAGE.enable: must be true: every generated panel currently includes storage"],
  });
});
