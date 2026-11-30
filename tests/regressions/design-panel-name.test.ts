import fs from "fs";
import os from "os";
import path from "path";

// Regression for the PR #11 audit: a panel name with no letters or digits (e.g. "!!!") passed
// both setup modes' validation, then crashed generation with a stack trace because
// sanitizeProjectName() could not turn it into a route segment. Both modes must reject it up
// front — the design-driven mode before asking for credentials — while still accepting names
// such as "My Cool Panel!" whose route segment is usable.

jest.mock("child_process", () => ({ execSync: jest.fn() }));

const SQLITE_SCHEMA_FIXTURE = path.join(__dirname, "..", "sampleDBs", "schema.sqlite.sql");

let groupMock: jest.Mock;
let cancelMock: jest.Mock;

function mockPrompts(answers: Record<string, unknown>) {
  jest.resetModules();
  groupMock = jest.fn(() => Promise.resolve(answers));
  cancelMock = jest.fn();
  jest.doMock("@clack/prompts", () => ({
    group: groupMock,
    // Hand the prompt's options back so a test can call its validate() directly.
    select: jest.fn((opts) => opts),
    text: jest.fn((opts) => opts),
    intro: jest.fn(),
    outro: jest.fn(),
    cancel: cancelMock,
  }));
}

describe("panel names without a usable route segment", () => {
  test("acaraje-design.json rejects them with a readable issue", () => {
    const { validateDesignConfig } = require("../../src/shared/design-config");
    const result = validateDesignConfig({
      PANEL: { config: { name: "!!!" } },
      DATABASE: { config: { orm: "prisma" } },
    });
    expect(result).toEqual({
      ok: false,
      issues: ["PANEL.config.name: Panel name must contain at least one letter or digit"],
    });
    expect(
      validateDesignConfig({
        PANEL: { config: { name: "My Cool Panel!" } },
        DATABASE: { config: { orm: "prisma" } },
      }).ok,
    ).toBe(true);
  });

  test("the basic setup's Panel name prompt rejects them and accepts usable names", async () => {
    mockPrompts({});
    const { buildSchemaSourcePrompts } = require("../../src/shared/schema-prompts");
    await buildSchemaSourcePrompts();
    const nameField = (groupMock.mock.calls[0][0] as Record<string, () => { validate: (v: string) => unknown }>).name;
    const { validate } = nameField();

    expect(validate("!!!")).toBe("Panel name must contain at least one letter or digit");
    expect(validate("My Cool Panel!")).toBeUndefined();
    expect(validate("")).toBeUndefined(); // blank falls back to the default name
  });

  test("design-driven setup stops before the credential prompts and generates nothing", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-regression-panel-name-"));
    const exitSpy = jest.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`);
    }) as never);
    const originalCwd = process.cwd();
    try {
      fs.mkdirSync(path.join(outDir, "database"));
      fs.copyFileSync(SQLITE_SCHEMA_FIXTURE, path.join(outDir, "database", "schema.sql"));
      fs.writeFileSync(
        path.join(outDir, "acaraje-design.json"),
        JSON.stringify({
          PANEL: { config: { name: "!!!" } },
          DATABASE: { config: { orm: "pure-sql", provider: "sqlite" } },
        }),
      );

      mockPrompts({ useDesignFile: true, username: "admin", password: "password" });
      process.chdir(outDir);
      const init = require("../../src/commands/init").default;

      await expect(init({})).rejects.toThrow("process.exit(1)");

      expect(groupMock).toHaveBeenCalledTimes(1); // only the install-mode question
      expect(cancelMock).toHaveBeenCalledWith(
        expect.stringContaining("PANEL.config.name: Panel name must contain at least one letter or digit"),
      );
      expect(fs.readdirSync(outDir).sort()).toEqual(["acaraje-design.json", "database"]);
    } finally {
      process.chdir(originalCwd);
      exitSpy.mockRestore();
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});
