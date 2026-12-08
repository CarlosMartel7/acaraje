import { code } from "ts-poet";
import { StorageProvider } from "../../src/shared/storage";

export type DbProvider = "postgresql" | "mysql" | "sqlite";
export type { StorageProvider };

const POSTGRES_SERVICE = `  postgres:
    image: postgres:16-alpine
    ports:
      - "5433:5432"
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: password
      POSTGRES_DB: acaraje_dev
    volumes:
      - postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres -d acaraje_dev"]
      interval: 5s
      timeout: 5s
      retries: 5`;

const MYSQL_SERVICE = `  mysql:
    image: mysql:8
    ports:
      - "3307:3306"
    environment:
      MYSQL_ROOT_PASSWORD: password
      MYSQL_DATABASE: acaraje_dev
    volumes:
      - mysql_data:/var/lib/mysql
    healthcheck:
      test: ["CMD", "mysqladmin", "ping", "-h", "localhost", "-ppassword"]
      interval: 5s
      timeout: 5s
      retries: 5`;

const MINIO_SERVICE = `  minio:
    image: minio/minio:latest
    ports:
      - "9000:9000"
      - "9001:9001"
    environment:
      MINIO_ROOT_USER: minioadmin
      MINIO_ROOT_PASSWORD: minioadmin
    volumes:
      - minio_data:/data
    command: server /data --console-address ":9001"`;

const GCS_SERVICE = `  # GCS emulator for local testing. No init container needed — bucket creation is handled
  # app-side via ensureGcsBucketReady(), same as MinIO's ensureMinioBucketReady().
  fake-gcs-server:
    image: fsouza/fake-gcs-server:latest
    ports:
      - "4443:4443"
    volumes:
      - gcs_data:/data
    command:
      - -scheme=http
      - -backend=filesystem
      - -filesystem-root=/data
      - -public-host=localhost:4443`;

// The Vercel Blob emulator (Payload's, pinned by version and digest) answers the Vercel Blob API
// locally. It has no authentication or access control, so it only listens on the loopback
// interface. The panel reaches it through VERCEL_BLOB_API_URL in .env.
const VERCEL_BLOB_EMULATOR_PORT = 3100;
export const VERCEL_BLOB_EMULATOR_API_URL = `http://localhost:${VERCEL_BLOB_EMULATOR_PORT}/api/blob`;

/** The emulator image, pinned by digest so every panel (and this repo's tests) runs the same build. */
export const VERCEL_BLOB_EMULATOR_IMAGE =
  "ghcr.io/payloadcms/vercel-blob-emulator:1.0.2@sha256:d46bfcb8d9023ac02409b5e647c07e95e939a83ac22721ae606cdb135e61342a";

const VERCEL_BLOB_SERVICE = `  # Vercel Blob emulator for local development only: no authentication, no access control.
  # Files persist in the vercel_blob_data volume across restarts.
  vercel-blob:
    image: ${VERCEL_BLOB_EMULATOR_IMAGE}
    ports:
      - "127.0.0.1:${VERCEL_BLOB_EMULATOR_PORT}:3000"
    environment:
      # Blob URLs the emulator returns point here, so the panel on the host can read them.
      EMULATOR_BASE_URL: http://localhost:${VERCEL_BLOB_EMULATOR_PORT}
    volumes:
      - vercel_blob_data:/data`;

const DB_VOLUME: Record<DbProvider, string | null> = {
  postgresql: "postgres_data",
  mysql: "mysql_data",
  // File-based — no container, no volume.
  sqlite: null,
};

// The local service (and its data volume) for each storage provider that has one.
const STORAGE_SERVICES: Record<StorageProvider, { service: string; volume: string } | null> = {
  minio: { service: MINIO_SERVICE, volume: "minio_data" },
  gcs: { service: GCS_SERVICE, volume: "gcs_data" },
  "vercel-blob": { service: VERCEL_BLOB_SERVICE, volume: "vercel_blob_data" },
};

/**
 * Built in parts from what the user actually picked during `init`: only the chosen database gets
 * a service (sqlite gets none — it's file-based), and only the chosen storage backend's service
 * is included, so picking minio never drags fake-gcs-server (or vice versa) into the compose file.
 */
export const writeDockerCompose = (dbProvider: DbProvider, storage: StorageProvider) => {
  const services: string[] = [];
  if (dbProvider === "postgresql") services.push(POSTGRES_SERVICE);
  if (dbProvider === "mysql") services.push(MYSQL_SERVICE);
  const storageService = STORAGE_SERVICES[storage];
  if (storageService) services.push(storageService.service);

  const volumeNames = [DB_VOLUME[dbProvider], storageService?.volume ?? null].filter(
    (v): v is string => v !== null,
  );
  const volumes = volumeNames.map((v) => `  ${v}:`).join("\n");

  const body = `services:\n${services.join("\n\n")}\n\nvolumes:\n${volumes}\n`;

  return code`${body}`;
};

export default writeDockerCompose;
