import * as p from "@clack/prompts";
import { DESIGN_FILE } from "../shared/design-config";
import { NO_PROTECTED_ROUTES_WARNING, initDesignFile } from "../shared/design-init";

export type DesignOptions = { init?: boolean };

const C = async (opts: DesignOptions = {}) => {
  if (!opts.init) {
    p.cancel(`Nothing to do. Run 'npx acaraje design --init' to generate a ${DESIGN_FILE}.`);
    process.exit(1);
  }

  p.intro(`Create ${DESIGN_FILE}`);
  const result = initDesignFile();
  if (!result.ok) {
    p.cancel(result.reason);
    process.exit(1);
  }

  p.log.success(`Created ${result.file}`);
  p.log.warn(NO_PROTECTED_ROUTES_WARNING);
  p.outro("Review the detected settings before running `npx acaraje update-schema`.");
};

export default C;
