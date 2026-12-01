import { DESIGN_FILE } from "../shared/design-config";

// What init tells the developer when the database can't hold Better Auth yet. Acaraje never
// creates or migrates authentication tables, so the message says what to change and how to resume.
export function missingStructuresMessage(problems: string[], orm: "prisma" | "pure-sql"): string {
  const howTo =
    orm === "prisma"
      ? "Bring the database in line with your schema.prisma yourself (for example `npx prisma db push` or `npx prisma migrate dev`)"
      : "Create or change these tables yourself in the database DATABASE_URL points to";
  return [
    "The database isn't ready for Better Auth:",
    ...problems.map((problem) => `  - ${problem}`),
    "",
    "acaraje never creates or migrates authentication tables, and nothing was changed in the database.",
    `${howTo}, adjusting AUTH.config.models in ${DESIGN_FILE} if your names differ, then run \`npx acaraje init\` again.`,
  ].join("\n");
}

export function databaseCheckFailedMessage(error: string): string {
  return [
    "Could not check the database for Better Auth:",
    `  ${error}`,
    "",
    "Make sure the database is running and DATABASE_URL in .env points to it, then run `npx acaraje init` again.",
  ].join("\n");
}

// create-admin found the email or username on an existing account. That account is never changed,
// so init stops before generating the panel.
export function adminConflictMessage(conflicts: string[]): string {
  return [
    `The ${conflicts.join(" and the ")} already ${conflicts.length > 1 ? "belong" : "belongs"} to an account.`,
    "acaraje never changes an existing account's password or access, so it was left untouched,",
    "no administrator was created, and the panel was not generated.",
    "Run `npx acaraje init` again with an email and username no account uses. If an earlier init run",
    "created this account, it is already an administrator: remove it yourself to create it again.",
  ].join("\n");
}

export function adminCreationFailedMessage(error: string): string {
  return [
    "Could not create the first administrator:",
    `  ${error}`,
    "",
    "No administrator was created and the panel was not generated. Fix the problem, then run `npx acaraje init` again.",
  ].join("\n");
}

// The panel failed to generate after the first administrator was created.
export function panelGenerationFailedMessage(error: string, admin: string): string {
  return [
    "Generating the panel failed:",
    `  ${error}`,
    "",
    `The first administrator (${admin}) was already created and still exists in the database.`,
    "Fix the problem and run `npx acaraje init` again with a different email and username, or remove that account first.",
  ].join("\n");
}
