import { code } from "ts-poet";
import { DbProvider, StorageProvider } from "./docker-compose.yml";

const DATABASE_URLS: Record<DbProvider, string> = {
  postgresql: `postgresql://postgres:password@localhost:5433/acaraje_dev?schema=public`,
  mysql: `mysql://root:password@localhost:3307/acaraje_dev`,
  sqlite: `file:./dev.db`,
};

const MINIO_ENV = `MINIO_ENDPOINT=localhost
MINIO_PORT=9000
MINIO_USE_SSL=false
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=minioadmin
MINIO_BUCKET=acaraje-dev`;

const GCS_ENV = `GCS_PROJECT_ID=acaraje-dev
GCS_BUCKET=acaraje-dev
GCS_API_ENDPOINT=http://localhost:4443`;

// Hosted Vercel Blob: the store's read-write token stays on the server, in this file only.
const VERCEL_BLOB_ENV = `# Vercel Blob: paste the read-write token of your Blob store (Vercel dashboard > Storage >
# your store > .env.local). It stays on the server and never reaches the browser.
BLOB_READ_WRITE_TOKEN=`;

const STORAGE_ENV: Record<StorageProvider, string> = {
  minio: MINIO_ENV,
  gcs: GCS_ENV,
  "vercel-blob": VERCEL_BLOB_ENV,
};

/**
 * Real, working .env — unlike .env.example, this carries the credentials the user actually chose
 * during `init` plus a freshly generated ACARAJE_AUTH_SECRET, so the generated project runs as-is.
 */
export const writeEnvFile = (
  dbProvider: DbProvider,
  storage: StorageProvider,
  username: string,
  password: string,
  authSecret: string,
) => {
  const storageEnv = STORAGE_ENV[storage];

  const body = `DATABASE_PROVIDER=${dbProvider}

DATABASE_URL="${DATABASE_URLS[dbProvider]}"

NODE_ENV=development

# Admin panel login (env-only — no Prisma auth models)
ACARAJE_ADMIN_USERNAME=${username}
ACARAJE_ADMIN_PASSWORD=${password}
ACARAJE_AUTH_SECRET=${authSecret}

${storageEnv}
`;

  return code`${body}`;
};

export type BetterAuthEnv = {
  // Kept from an existing .env, so re-running init never points the panel at another database.
  databaseUrl?: string;
  // Signs Better Auth's cookies; kept from an existing .env so existing sessions stay valid.
  secret: string;
  // The panel's public URL, which Better Auth checks request origins against.
  url?: string;
};

/**
 * .env for a Better Auth panel. Accounts live in the database, so there are no admin credentials
 * here: only Better Auth's signing secret and the panel's URL.
 */
export const writeBetterAuthEnvFile = (dbProvider: DbProvider, storage: StorageProvider, auth: BetterAuthEnv) => {
  const storageEnv = STORAGE_ENV[storage];
  const databaseUrl = auth.databaseUrl ?? `"${DATABASE_URLS[dbProvider]}"`;

  const body = `DATABASE_PROVIDER=${dbProvider}

DATABASE_URL=${databaseUrl}

NODE_ENV=development

# Better Auth: accounts are stored in your database (see acaraje-design.json's AUTH section).
BETTER_AUTH_SECRET=${auth.secret}
BETTER_AUTH_URL=${auth.url ?? "http://localhost:3000"}

${storageEnv}
`;

  return code`${body}`;
};

export default writeEnvFile;
