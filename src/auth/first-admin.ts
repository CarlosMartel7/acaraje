import * as p from "@clack/prompts";
import z from "zod";
import { BetterAuthConfig } from "../shared/design-config";

// The first administrator, as scripts/acaraje-auth.ts create-admin reads it from stdin. It is never
// written to a file: init hands it straight to the script.
export type FirstAdmin = {
  email: string;
  username?: string;
  password: string;
  access: string;
};

// Better Auth's own defaults (emailAndPassword and the username plugin), so a value the prompt
// accepts is one Better Auth accepts too.
export const PASSWORD_LENGTH = { min: 8, max: 128 } as const;
const USERNAME_LENGTH = { min: 3, max: 30 } as const;
const USERNAME_CHARACTERS = /^[a-zA-Z0-9_.]+$/;

const emailSchema = z.email("Enter a valid email address");
const usernameSchema = z
  .string()
  .min(USERNAME_LENGTH.min, `Username must be at least ${USERNAME_LENGTH.min} characters`)
  .max(USERNAME_LENGTH.max, `Username cannot exceed ${USERNAME_LENGTH.max} characters`)
  .regex(USERNAME_CHARACTERS, "Use only letters, digits, underscores and dots");
const passwordSchema = z
  .string()
  .min(PASSWORD_LENGTH.min, `Password must be at least ${PASSWORD_LENGTH.min} characters`)
  .max(PASSWORD_LENGTH.max, `Password cannot exceed ${PASSWORD_LENGTH.max} characters`);

const firstIssue = (schema: z.ZodType, value: unknown) => {
  const result = schema.safeParse(value);
  return result.success ? undefined : result.error.issues[0]?.message;
};

// What the first-admin prompts ask, given the design. Exported for the prompt callbacks' tests.
export const validateEmail = (value: string | undefined) => firstIssue(emailSchema, (value ?? "").trim());
export const validateUsername = (value: string | undefined) => firstIssue(usernameSchema, (value ?? "").trim());
export const validatePassword = (value: string | undefined) => firstIssue(passwordSchema, value ?? "");

type Answers = { email: string; username?: string; password: string; confirmation: string; access?: string };

// Asks for the first administrator: the email (Better Auth requires one on every account), the
// username when people sign in with one, a hidden password typed twice, and which allowed access
// value to give it when there is a choice.
export async function askFirstAdmin(config: BetterAuthConfig): Promise<FirstAdmin> {
  const usesUsername = config.signIn.identifiers.includes("username");
  const signsInWithEmail = config.signIn.identifiers.includes("email");
  const { allowedValues } = config.access;

  p.log.step("Create the first administrator");
  const answers = (await p.group(
    {
      email: () =>
        p.text({
          message: signsInWithEmail ? "Email" : "Email (Better Auth requires one on every account; you'll sign in with your username)",
          validate: validateEmail,
        }),
      username: () => {
        if (!usesUsername) return;
        return p.text({ message: "Username", validate: validateUsername });
      },
      password: () => p.password({ message: "Password", validate: validatePassword }),
      confirmation: ({ results }) =>
        p.password({
          message: "Confirm the password",
          validate: (value) => (value === results.password ? undefined : "The passwords don't match"),
        }),
      access: () => {
        if (allowedValues.length < 2) return;
        return p.select({
          message: `Panel access (${config.access.field})`,
          options: allowedValues.map((value) => ({ value, label: value })),
          initialValue: allowedValues[0],
        });
      },
    },
    {
      onCancel: () => {
        p.cancel("Setup canceled. No administrator was created and the panel was not generated.");
        process.exit(1);
      },
    },
  )) as Answers;

  return {
    email: answers.email.trim(),
    ...(usesUsername ? { username: (answers.username ?? "").trim() } : {}),
    password: answers.password,
    access: answers.access ?? allowedValues[0],
  };
}

// The identifier the administrator signs in with, for messages.
export function adminLabel(admin: FirstAdmin, config: BetterAuthConfig): string {
  return config.signIn.identifiers[0] === "username" && admin.username ? admin.username : admin.email;
}
