import { code } from "ts-poet";

// Storage failures the panel reports on their own terms, each with the HTTP status the drive
// routes answer with. Any other error is an unexpected store failure (500).
export const writeStorageErrors = () => code`
/** A storage request the panel refuses before touching the store, such as deleting the root. */
export class StorageRequestError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "StorageRequestError";
  }
}

/** The store can't be used as configured: missing or rejected credentials, or an unknown store. */
export class StorageConfigurationError extends Error {
  readonly status = 503;
  constructor(message: string) {
    super(message);
    this.name = "StorageConfigurationError";
  }
}

/** The store couldn't be reached, or didn't answer in time. */
export class StorageUnavailableError extends Error {
  readonly status = 503;
  constructor(message: string) {
    super(message);
    this.name = "StorageUnavailableError";
  }
}

/** A deletion removed some objects and failed on others, which are still in the store. */
export class PartialDeletionError extends Error {
  readonly status = 500;
  constructor(readonly remaining: string[]) {
    super(
      \`Some files could not be deleted and are still in storage (\${remaining.length} item(s)). The listing shows what is left; try again to delete them.\`,
    );
    this.name = "PartialDeletionError";
  }
}

/** A write found its path in another state than the caller saw: taken, or at another version. */
export class StorageConflictError extends Error {
  readonly status = 409;
  /** What is stored at the path now; null when nothing is. */
  constructor(readonly current: Storage.FileVersion | null) {
    super("The file changed since it was read");
    this.name = "StorageConflictError";
  }
}

/** A replace on a store that can't refuse a write over a newer version (the local Blob emulator). */
export class ReplaceUnsupportedError extends Error {
  readonly status = 409;
  constructor(message = "This store can't replace a file safely: rename the upload, or delete the existing file first.") {
    super(message);
    this.name = "ReplaceUnsupportedError";
  }
}

/** An upload larger than the panel accepts. */
export class FileTooLargeError extends Error {
  readonly status = 413;
  constructor(message: string) {
    super(message);
    this.name = "FileTooLargeError";
  }
}

/** The storage failures whose messages are written for the admin: they say what to fix. */
export function isKnownStorageError(err: unknown): err is Error {
  return (
    err instanceof StorageRequestError ||
    err instanceof StorageConfigurationError ||
    err instanceof StorageUnavailableError ||
    err instanceof PartialDeletionError ||
    err instanceof StorageConflictError ||
    err instanceof ReplaceUnsupportedError ||
    err instanceof FileTooLargeError
  );
}

/**
 * The message a drive response may carry: a known storage failure's own message, otherwise
 * \`fallback\`. An unexpected error's message can hold hosts, tokens or SDK internals, so it is
 * only logged on the server.
 */
export function storageErrorMessage(err: unknown, fallback: string): string {
  return isKnownStorageError(err) ? err.message : fallback;
}

/** The HTTP status a drive route answers a storage error with. */
export function storageErrorStatus(err: unknown): number {
  if (
    err instanceof StorageRequestError ||
    err instanceof StorageConfigurationError ||
    err instanceof StorageUnavailableError ||
    err instanceof PartialDeletionError ||
    err instanceof StorageConflictError ||
    err instanceof ReplaceUnsupportedError ||
    err instanceof FileTooLargeError
  ) {
    return err.status;
  }
  return 500;
}
`;

export default writeStorageErrors;
