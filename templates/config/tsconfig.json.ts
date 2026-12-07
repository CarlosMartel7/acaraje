import { code } from "ts-poet";

const tsconfigJson = {
  compilerOptions: {
    // The type-check target for `next build` (SWC compiles for the browsers). Generated code uses
    // BigInt, including ** on bigint values (lib/import/values.ts), which needs ES2020.
    target: "es2020",
    lib: ["dom", "dom.iterable", "esnext"],
    allowJs: true,
    skipLibCheck: true,
    strict: true,
    noEmit: true,
    esModuleInterop: true,
    module: "esnext",
    moduleResolution: "bundler",
    resolveJsonModule: true,
    isolatedModules: true,
    jsx: "preserve",
    incremental: true,
    plugins: [{ name: "next" }],
    paths: { "@/*": ["./*"] },
  },
  include: ["next-env.d.ts", "global.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  // acaraje-update-conflict/ holds copies `acaraje update-schema` offers for protected routes that
  // conflict with the schema; .acaraje-update-staging/ is its scratch folder. Neither is part of
  // the panel.
  exclude: ["node_modules", "acaraje-update-conflict", ".acaraje-update-staging"],
};

export const writeTsconfigJson = () => code`${JSON.stringify(tsconfigJson, null, 2)}\n`;

export default writeTsconfigJson;
