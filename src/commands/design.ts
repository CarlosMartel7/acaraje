import * as p from "@clack/prompts";
import { DESIGN_FILE } from "../shared/design-config";
import { BETTER_AUTH_QUESTION, NO_PROTECTED_ROUTES_WARNING, initDesignFile } from "../shared/design-init";

export type DesignOptions = { init?: boolean };

// The one setup question `design --init` asks: everything else is detected from the project.
// Better Auth is opt-in, so "No" is the default answer.
async function askBetterAuth(): Promise<boolean> {
  const answer = await p.confirm({ message: BETTER_AUTH_QUESTION, initialValue: false });
  if (p.isCancel(answer)) {
    p.cancel("Setup canceled");
    process.exit(1);
  }
  return answer === true;
}

const C = async (opts: DesignOptions = {}) => {
  if (!opts.init) {
    p.cancel(`Nothing to do. Run 'npx acaraje design --init' to generate a ${DESIGN_FILE}.`);
    process.exit(1);
  }

  p.intro(`Create ${DESIGN_FILE}`);
  const betterAuth = await askBetterAuth();
  const result = initDesignFile(process.cwd(), { betterAuth });
  if (!result.ok) {
    p.cancel(result.reason);
    process.exit(1);
  }

  p.log.success(`Created ${result.file}`);
  p.log.warn(NO_PROTECTED_ROUTES_WARNING);
  if (betterAuth) {
    p.log.info(
      `Better Auth was configured with its standard model and field names, email sign-in, and panel access for ` +
        `users whose role is "admin". Edit AUTH.config in ${DESIGN_FILE} to match your schema.`,
    );
  }
  p.outro("Review the detected settings before running `npx acaraje init` or `npx acaraje update-schema`.");
};

export default C;
