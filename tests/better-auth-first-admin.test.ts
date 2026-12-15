import { BetterAuthConfig, DesignConfig, validateDesignConfig } from "../src/shared/design-config";
import { adminConflictMessage, adminCreationFailedMessage } from "../src/auth/messages";

// @clack/prompts is replaced so each prompt returns its own options: the test can then inspect what
// would be asked and run the prompts' validators, while p.group returns the canned answers.
const CANCEL = Symbol("cancel");
let groupAnswers: Record<string, unknown> = {};
let groupFields: Record<string, (opts: { results: Record<string, unknown> }) => unknown> = {};
let onCancel: (() => void) | undefined;

jest.mock("@clack/prompts", () => ({
  text: jest.fn((options) => ({ kind: "text", ...options })),
  password: jest.fn((options) => ({ kind: "password", ...options })),
  select: jest.fn((options) => ({ kind: "select", ...options })),
  cancel: jest.fn(),
  log: { step: jest.fn(), success: jest.fn() },
  isCancel: (value: unknown) => value === CANCEL,
  group: jest.fn(async (fields, options) => {
    groupFields = fields;
    onCancel = options?.onCancel;
    return groupAnswers;
  }),
}));

import { askFirstAdmin, validateEmail, validatePassword, validateUsername } from "../src/auth/first-admin";

function config(auth: Record<string, unknown> = {}): BetterAuthConfig {
  const result = validateDesignConfig({
    DATABASE: { config: { orm: "prisma" } },
    AUTH: { config: { mode: "better-auth", access: { field: "role", allowedValues: ["ADMIN"] }, ...auth } },
  });
  if (!result.ok) throw new Error(result.issues.join("\n"));
  return (result.config as DesignConfig).AUTH.config as BetterAuthConfig;
}

// Runs one of the group's prompt callbacks; undefined means the prompt is skipped.
const prompt = (name: string, results: Record<string, unknown> = {}) => groupFields[name]?.({ results }) as any;

describe("askFirstAdmin", () => {
  test("asks for the email and a hidden password typed twice, and gives the only access value", async () => {
    groupAnswers = { email: " root@example.com ", password: "correct horse", confirmation: "correct horse" };

    const admin = await askFirstAdmin(config());

    expect(admin).toEqual({ email: "root@example.com", password: "correct horse", access: "ADMIN" });
    expect(prompt("email")).toMatchObject({ kind: "text", message: "Email" });
    expect(prompt("username")).toBeUndefined();
    expect(prompt("password")).toMatchObject({ kind: "password" });
    expect(prompt("confirmation", { password: "correct horse" })).toMatchObject({ kind: "password" });
    expect(prompt("access")).toBeUndefined();
  });

  test("rejects a confirmation that doesn't match", async () => {
    groupAnswers = { email: "root@example.com", password: "correct horse", confirmation: "correct horse" };
    await askFirstAdmin(config());

    const confirmation = prompt("confirmation", { password: "correct horse" });
    expect(confirmation.validate("correct hose")).toBe("The passwords don't match");
    expect(confirmation.validate("correct horse")).toBeUndefined();
  });

  test("asks for the username, and still for the email Better Auth requires, when people sign in with usernames", async () => {
    groupAnswers = { email: "root@example.com", username: " Root ", password: "correct horse", confirmation: "correct horse" };

    const admin = await askFirstAdmin(config({ signIn: { identifiers: ["username"] } }));

    expect(admin).toEqual({ email: "root@example.com", username: "Root", password: "correct horse", access: "ADMIN" });
    expect(prompt("username")).toMatchObject({ kind: "text", message: "Username" });
    expect(prompt("email").message).toContain("Better Auth requires one on every account");
  });

  test("offers every allowed access value, defaulting to the first", async () => {
    groupAnswers = { email: "root@example.com", password: "correct horse", confirmation: "correct horse", access: "EDITOR" };
    const auth = config({ access: { field: "role", allowedValues: ["ADMIN", "EDITOR"] } });

    const admin = await askFirstAdmin(auth);

    expect(admin.access).toBe("EDITOR");
    expect(prompt("access")).toMatchObject({
      kind: "select",
      initialValue: "ADMIN",
      options: [
        { value: "ADMIN", label: "ADMIN" },
        { value: "EDITOR", label: "EDITOR" },
      ],
    });
  });

  test("cancelling stops init, saying nothing was created", async () => {
    groupAnswers = { email: "root@example.com", password: "correct horse", confirmation: "correct horse" };
    await askFirstAdmin(config());
    const exit = jest.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`);
    }) as never);
    try {
      expect(() => onCancel?.()).toThrow("process.exit(1)");
      const { cancel } = require("@clack/prompts") as { cancel: jest.Mock };
      expect(cancel).toHaveBeenCalledWith(expect.stringContaining("No administrator was created"));
    } finally {
      exit.mockRestore();
    }
  });
});

describe("first-admin validation, matching Better Auth's defaults", () => {
  test("emails", () => {
    expect(validateEmail("root@example.com")).toBeUndefined();
    expect(validateEmail("root")).toBe("Enter a valid email address");
    expect(validateEmail(undefined)).toBe("Enter a valid email address");
  });

  test("usernames: 3 to 30 letters, digits, underscores and dots", () => {
    expect(validateUsername("root.admin_1")).toBeUndefined();
    expect(validateUsername("ro")).toBe("Username must be at least 3 characters");
    expect(validateUsername("x".repeat(31))).toBe("Username cannot exceed 30 characters");
    expect(validateUsername("root admin")).toBe("Use only letters, digits, underscores and dots");
  });

  test("passwords: 8 to 128 characters", () => {
    expect(validatePassword("12345678")).toBeUndefined();
    expect(validatePassword("1234567")).toBe("Password must be at least 8 characters");
    expect(validatePassword("x".repeat(129))).toBe("Password cannot exceed 128 characters");
  });
});

describe("first-admin failure messages", () => {
  test("a taken email or username was left untouched, and nothing was generated", () => {
    const message = adminConflictMessage(['email "root@example.com"', 'username "root"']);
    expect(message).toContain('The email "root@example.com" and the username "root" already belong to an account.');
    expect(message).toContain("left untouched");
    expect(message).toContain("the panel was not generated");
    expect(adminConflictMessage(['email "a@b.co"'])).toContain('The email "a@b.co" already belongs to an account.');
  });

  test("a failed creation says no administrator exists", () => {
    const message = adminCreationFailedMessage("Username is too short");
    expect(message).toContain("  Username is too short");
    expect(message).toContain("No administrator was created and the panel was not generated");
  });
});
