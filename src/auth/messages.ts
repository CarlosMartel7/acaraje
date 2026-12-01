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
