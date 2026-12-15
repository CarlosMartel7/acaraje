import { code } from "ts-poet";
import { DbProvider, StorageProvider, VERCEL_BLOB_EMULATOR_API_URL } from "./docker-compose.yml";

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

// The local emulator from docker-compose.yml (\`docker compose up -d vercel-blob\`). It accepts any
// token shaped like a real one and checks none, so this dummy value is only good for local use.
const VERCEL_BLOB_EMULATOR_ENV = `# Vercel Blob, local emulator (\`docker compose up -d vercel-blob\`). The emulator checks no
# credentials, so this token is a placeholder. To use a hosted Blob store instead, delete the
# VERCEL_BLOB_API_URL line, set your store's read-write token here, and restart the panel.
BLOB_READ_WRITE_TOKEN=vercel_blob_rw_emulator_local
VERCEL_BLOB_API_URL=${VERCEL_BLOB_EMULATOR_API_URL}`;

// Where the panel's storage lives: which provider, and whether its local Docker service is used.
export type StorageEnv = { provider: StorageProvider; docker: boolean };

function storageEnv({ provider, docker }: StorageEnv): string {
  switch (provider) {
    case "minio":
      return MINIO_ENV;
    case "gcs":
      return GCS_ENV;
    case "vercel-blob":
      return docker ? VERCEL_BLOB_EMULATOR_ENV : VERCEL_BLOB_ENV;
  }
}

/**
 * Real, working .env — unlike .env.example, this carries the credentials the user actually chose
 * during `init` plus a freshly generated ACARAJE_AUTH_SECRET, so the generated project runs as-is.
 */
export const writeEnvFile = (
  dbProvider: DbProvider,
  storage: StorageEnv,
  username: string,
  password: string,
  authSecret: string,
) => {

  const body = `DATABASE_PROVIDER=${dbProvider}

DATABASE_URL="${DATABASE_URLS[dbProvider]}"

NODE_ENV=development

# Admin panel login (env-only — no Prisma auth models)
ACARAJE_ADMIN_USERNAME=${username}
ACARAJE_ADMIN_PASSWORD=${password}
ACARAJE_AUTH_SECRET=${authSecret}

${storageEnv(storage)}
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
export const writeBetterAuthEnvFile = (dbProvider: DbProvider, storage: StorageEnv, auth: BetterAuthEnv) => {
  const databaseUrl = auth.databaseUrl ?? `"${DATABASE_URLS[dbProvider]}"`;

  const body = `DATABASE_PROVIDER=${dbProvider}

DATABASE_URL=${databaseUrl}

NODE_ENV=development

# Better Auth: accounts are stored in your database (see acaraje-design.json's AUTH section).
BETTER_AUTH_SECRET=${auth.secret}
BETTER_AUTH_URL=${auth.url ?? "http://localhost:3000"}

${storageEnv(storage)}
`;

  return code`${body}`;
};

export default writeEnvFile;
