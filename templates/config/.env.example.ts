import { code } from "ts-poet";

const ENV_AUTH = `# Admin panel login (env-only — no Prisma auth models)
ACARAJE_ADMIN_USERNAME=admin
ACARAJE_ADMIN_PASSWORD=change-me
# Generate with: openssl rand -base64 32
ACARAJE_AUTH_SECRET=`;

const BETTER_AUTH = `# Better Auth: accounts live in your database (see acaraje-design.json's AUTH section).
# Generate with: openssl rand -base64 32
BETTER_AUTH_SECRET=
# The panel's public URL; Better Auth checks request origins against it.
BETTER_AUTH_URL=http://localhost:3000`;

export const writeEnvExample = (auth: "env" | "better-auth" = "env") => code`
# Set to false to disable local development tools. Production always disables them.
# ACARAJE_DEV_TOOLS=false

# Which prisma/schema.<provider>.prisma variant \`npm run db:generate|db:push|db:studio\` selects
# (via scripts/select-schema.ts, run automatically as a \`pre*\` hook). One of: postgresql | mysql | sqlite.
# Force a specific variant regardless of this value with \`npm run db:use:<provider>\`.
DATABASE_PROVIDER=postgresql

# DATABASE_URL — pick the one matching DATABASE_PROVIDER above, comment out the others.

# postgresql (matches docker-compose's \`postgres\` service)
DATABASE_URL="postgresql://postgres:password@localhost:5433/acaraje_dev?schema=public"

# mysql (matches docker-compose's \`mysql\` service)
# DATABASE_URL="mysql://root:password@localhost:3307/acaraje_dev"

# sqlite (file-based, no docker service needed; prisma/*.db is gitignored)
# DATABASE_URL="file:./dev.db"

NODE_ENV=development

${auth === "env" ? ENV_AUTH : BETTER_AUTH}

# Data Export limits (optional). An export over either one is refused, never cut short.
# Most records one export may contain (default 10000).
# ACARAJE_EXPORT_MAX_ROWS=10000
# Most bytes one export may read and generate (default 67108864, i.e. 64 MiB).
# ACARAJE_EXPORT_MAX_BYTES=67108864

# Bulk Update (optional). Most records one bulk update may change (default 100). Each update runs
# in one transaction, so raise it only as far as the database's lock and request timeouts allow.
# ACARAJE_BULK_UPDATE_MAX_RECORDS=100

# Data Import limits per uploaded file (defaults: 2 MB and 10,000 rows). Raise them only as far as
# the server's memory and request timeout allow.
# ACARAJE_IMPORT_MAX_BYTES=2097152
# ACARAJE_IMPORT_MAX_ROWS=10000

# Drive uploads (optional). Largest file one upload may carry, in bytes. Vercel Blob panels default
# to 4194304 (4 MiB), under Vercel's 4.5 MB request limit; MinIO and GCS panels set none.
# ACARAJE_UPLOAD_MAX_BYTES=4194304

# MinIO — matches docker-compose defaults
MINIO_ENDPOINT=localhost
MINIO_PORT=9000
MINIO_USE_SSL=false
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=minioadmin
MINIO_BUCKET=acaraje-dev

# GCS — only read when scripts/storage-settings.ts sets CURRENT_STORAGE_PROVIDER = "gcs".
GCS_PROJECT_ID=acaraje-dev
GCS_BUCKET=acaraje-dev
# Local emulator only (fake-gcs-server via \`docker compose up -d fake-gcs-server\`). Omit for real GCS.
GCS_API_ENDPOINT=http://localhost:4443
# Real GCS auth uses Application Default Credentials — point this at a service-account JSON key
# (files matching *-service-account*.json are gitignored) or omit when running on GCP infra with
# an attached service account.
# GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/acaraje-service-account.json

# Vercel Blob — only read by panels generated with the "vercel-blob" storage provider.
# The read-write token of your Blob store (Vercel dashboard > Storage > your store > .env.local).
# BLOB_READ_WRITE_TOKEN=
# Local emulator (\`docker compose up -d vercel-blob\`): use these two lines instead. To switch to a
# hosted store, delete the VERCEL_BLOB_API_URL line, set the hosted token and restart the panel.
# BLOB_READ_WRITE_TOKEN=vercel_blob_rw_emulator_local
# VERCEL_BLOB_API_URL=http://localhost:3100/api/blob
`;

export default writeEnvExample;
