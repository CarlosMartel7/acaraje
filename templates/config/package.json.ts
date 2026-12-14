import { code } from "ts-poet";
import { DbProvider } from "./docker-compose.yml";
import { ApiLayer } from "../../src/shared/api-layer";

// kysely itself is dependency-free and lightweight enough to ship unconditionally (matching how
// @prisma/client/prisma below are also always included regardless of the ORM actually chosen);
// only the provider-specific driver differs, so that part is picked per dbProvider.
const KYSELY_DRIVER_DEPS: Record<DbProvider, Record<string, string>> = {
  postgresql: { pg: "^8.16.3" },
  mysql: { mysql2: "^3.15.3" },
  sqlite: { "better-sqlite3": "^12.6.0" },
};

const KYSELY_DRIVER_DEV_DEPS: Record<DbProvider, Record<string, string>> = {
  postgresql: { "@types/pg": "^8.15.6" },
  mysql: {},
  sqlite: { "@types/better-sqlite3": "^7.6.13" },
};

// Only the tRPC flavor needs these; @tanstack/react-query (below) is shared by both.
const API_LAYER_DEPS: Record<ApiLayer, Record<string, string>> = {
  rest: {},
  trpc: {
    "@trpc/client": "^11.19.0",
    "@trpc/server": "^11.19.0",
    "@trpc/tanstack-react-query": "^11.19.0",
  },
};

const packageJson = {
  name: "acaraje-admin",
  version: "0.1.0",
  private: true,
  scripts: {
    dev: "next dev",
    build: "next build",
    start: "next start",
    "db:generate": "prisma generate",
    "db:push": "prisma db push",
    "db:seed": "tsx prisma/seed.ts",
  },
  dependencies: {
    "@base-ui/react": "^1.9.0",
    // Lays out the Models diagram (lib/schema-diagram-layout.ts); ships its own types.
    "sigma": "^3.0.3",
    "graphology": "^0.26.0",
    "@dagrejs/dagre": "^3.1.4",
    "@faker-js/faker": "^10.3.0",
    "@google-cloud/storage": "^7.21.0",
    "@lucide/lab": "^0.1.2",
    "@prisma/client": "^5.22.0",
    "@radix-ui/react-accordion": "^1.2.1",
    "@radix-ui/react-checkbox": "^1.3.3",
    "@radix-ui/react-dialog": "^1.1.2",
    "@radix-ui/react-dropdown-menu": "^2.1.2",
    "@radix-ui/react-icons": "^1.3.0",
    "@radix-ui/react-label": "^2.1.0",
    "@radix-ui/react-popover": "^1.1.2",
    "@radix-ui/react-scroll-area": "^1.2.1",
    "@radix-ui/react-select": "^2.1.2",
    "@radix-ui/react-separator": "^1.1.0",
    "@radix-ui/react-slot": "^1.1.0",
    "@radix-ui/react-tabs": "^1.1.1",
    "@radix-ui/react-tooltip": "^1.1.4",
    "@tanstack/charts": "^0.12.0",
    "@tanstack/react-form": "^1.33.5",
    "@tanstack/react-query": "^5.101.4",
    "@tanstack/react-table": "^9.1.2",
    "@vercel/blob": "^2.9.0",
    "@xyflow/react": "^12.10.1",
    autoprefixer: "^10.4.27",
    "class-variance-authority": "^0.7.1",
    clsx: "^2.1.1",
    // Zips the XLSX workbooks lib/export/xlsx.ts writes.
    fflate: "^0.8.3",
    kysely: "^0.28.9",
    "lucide-react": "^0.577.0",
    minio: "^8.0.7",
    // Floor is the first release patched for every published Next.js security advisory that
    // affects these apps (tests/regressions/next-security-floor.test.ts). The caret lets new
    // projects pick up later patch and minor releases.
    next: "^16.4.6",
    react: "^19.0.0",
    "react-dom": "^19.0.0",
    "tailwind-merge": "^2.5.5",
    "tailwindcss-animate": "^1.0.7",
    zod: "^4.4.3",
  },
  devDependencies: {
    "@types/node": "^20",
    "@types/react": "^19",
    "@types/react-dom": "^19",
    postcss: "^8",
    prisma: "^5.22.0",
    tailwindcss: "^3.4.1",
    tsx: "^4.19.2",
    typescript: "^5",
    vitest: "^4.1.10",
  },
};

// Only Better Auth panels need it (see templates/lib/auth/better-auth.ts). The floor is the release
// acaraje's Better Auth integration was verified against; Better Auth itself needs kysely 0.28.17+.
const AUTH_DEPS: Record<AuthMode, Record<string, string>> = {
  env: {},
  "better-auth": { "better-auth": "^1.7.29", kysely: "^0.28.17" },
};

export type AuthMode = "env" | "better-auth";

// Packages every generated panel declares, whatever its options. Registry components may import
// them without listing them as their own dependencies (src/registry/contract.ts).
export const PANEL_PACKAGES: readonly string[] = Object.keys(packageJson.dependencies);

export const writePackageJson = (dbProvider: DbProvider, api: ApiLayer = "rest", auth: AuthMode = "env") => {
  const withDriver = {
    ...packageJson,
    dependencies: {
      ...packageJson.dependencies,
      ...KYSELY_DRIVER_DEPS[dbProvider],
      ...API_LAYER_DEPS[api],
      ...AUTH_DEPS[auth],
    },
    devDependencies: {
      ...packageJson.devDependencies,
      ...KYSELY_DRIVER_DEV_DEPS[dbProvider],
    },
  };

  return code`${JSON.stringify(withDriver, null, 2)}\n`;
};

export default writePackageJson;
