import { code } from "ts-poet";

// How mapped field values look, shared by the record forms (reading what a record holds, checking
// what an admin typed) and the server's write validation. It never touches storage, so it is safe
// in the browser; lib/crud/field-writes.ts adds the storage checks on the server.
export const writeFieldValues = () => code`
/** A problem with one mapped field, or with one item (by its position) of a multiple field. */
export interface FieldIssue {
  field: string;
  /** The item's position in a multiple field's list; absent for the field as a whole. */
  index?: number;
  message: string;
}

/**
 * The file references a stored value holds, in order. A single field holds one path or URL, read
 * literally: a name such as "[draft]cover.png" is a path, not a list. A multiple field's JSON array
 * may arrive parsed (PostgreSQL, MySQL, Prisma) or as JSON text (SQLite); a plain string there
 * reads as one reference, and anything else, such as a malformed list, as no files.
 */
export function readFileReferences(value: unknown, multiple: boolean): string[] {
  if (value === null || value === undefined || value === "") return [];
  if (!multiple) return typeof value === "string" ? [value] : [];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && item !== "");
  if (typeof value !== "string") return [];
  if (!value.trim().startsWith("[")) return [value];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? readFileReferences(parsed, true) : [];
  } catch {
    return [];
  }
}

/** Whether a reference is an external URL (http or https) rather than a storage path. */
export function isExternalUrl(reference: string): boolean {
  return /^https?:\\/\\//i.test(reference.trim());
}

// Query parameters that make a URL a temporary, signed link to a storage object (S3/MinIO, GCS,
// Azure). Such a link expires and carries a credential, so it is never stored as a reference.
const SIGNED_URL_PARAMS = [/^x-amz-(signature|credential|security-token)$/i, /^x-goog-(signature|credential)$/i, /^(signature|sig|googleaccessid)$/i];

/** Why an external URL can't be stored as entered, or null when it can. The server never fetches it. */
export function externalUrlProblem(reference: string): string | null {
  let url: URL;
  try {
    url = new URL(reference.trim());
  } catch {
    return "isn't a valid URL";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "must be an http or https URL";
  if (url.username || url.password) return "must not contain a user name or password";
  for (const name of url.searchParams.keys()) {
    if (SIGNED_URL_PARAMS.some((pattern) => pattern.test(name))) {
      return "is a temporary signed link; use a permanent URL, or pick the file from Drive";
    }
  }
  return null;
}

/** Why a value can't be a storage path, or null when it can. */
export function storagePathProblem(reference: string): string | null {
  if (reference.trim() === "") return "is empty";
  if (reference !== reference.trim()) return "has spaces at the start or end";
  if (reference.startsWith("/")) return "must not start with /";
  if (reference.endsWith("/")) return "is a folder, not a file";
  if (/[\\u0000-\\u001f\\u007f]/.test(reference)) return "contains control characters";
  return null;
}

/** The file name a reference shows: the last segment of a path or of a URL's path. */
export function referenceName(reference: string): string {
  if (isExternalUrl(reference)) {
    try {
      const segments = new URL(reference).pathname.split("/").filter(Boolean);
      return decodeURIComponent(segments.at(-1) ?? reference);
    } catch {
      return reference;
    }
  }
  return reference.split("/").filter(Boolean).at(-1) ?? reference;
}

/** Whether a MIME type is one of the accepted types or families ("image/*"); null accepts any type. */
export function acceptsMimeType(accepted: string[] | null, mimeType: string): boolean {
  if (!accepted) return true;
  const type = mimeType.toLowerCase().split(";")[0].trim();
  return accepted.some((entry) => (entry.endsWith("/*") ? type.startsWith(entry.slice(0, -1)) : type === entry));
}

/** The field issues a refused record save carried: REST's ApiError.fieldIssues, or a tRPC error's
 *  data.fieldIssues. Empty for any other error. */
export function fieldIssuesOf(error: unknown): FieldIssue[] {
  if (!error || typeof error !== "object") return [];
  const own = (error as { fieldIssues?: unknown }).fieldIssues;
  const data = (error as { data?: { fieldIssues?: unknown } | null }).data?.fieldIssues;
  const issues = Array.isArray(own) ? own : Array.isArray(data) ? data : [];
  return issues.filter((issue): issue is FieldIssue => !!issue && typeof issue.field === "string" && typeof issue.message === "string");
}

// Common file extensions and their types, for hints in the file picker before a save. Drive
// listings carry no content type; the server checks the type a file was actually stored with.
const EXTENSION_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  bmp: "image/bmp", svg: "image/svg+xml", ico: "image/x-icon", pdf: "application/pdf", txt: "text/plain", csv: "text/csv",
  json: "application/json", zip: "application/zip", doc: "application/msword", xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  mp3: "audio/mpeg", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
};

/** The type a file name suggests, or null when its extension isn't a common one. */
export function guessMimeType(name: string): string | null {
  const extension = name.split(".").pop()?.toLowerCase();
  return extension && extension !== name.toLowerCase() ? (EXTENSION_TYPES[extension] ?? null) : null;
}

/** A color in the "hex" format: #RRGGBB, stored in lowercase. Null when the value isn't one. */
/** A file size for people: bytes below 1 KB, whole KB (rounded up) below 1 MB, then MB. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return \`\${bytes} B\`;
  if (bytes < 1024 * 1024) return \`\${Math.ceil(bytes / 1024)} KB\`;
  return \`\${(bytes / (1024 * 1024)).toFixed(1).replace(/\\.0$/, "")} MB\`;
}

/** A size over a limit and the limit, as two sizes that read differently: exact bytes when rounding
 *  would make them look equal ("1,600 bytes" against "1,500 bytes", not "2 KB" against "2 KB"). */
export function sizeOverLimit(size: number, limit: number): [string, string] {
  const [shown, max] = [formatFileSize(size), formatFileSize(limit)];
  if (shown !== max) return [shown, max];
  const exact = (bytes: number) => \`\${bytes.toLocaleString("en-US")} bytes\`;
  return [exact(size), exact(limit)];
}

export function normalizeHexColor(value: string): string | null {
  const trimmed = value.trim();
  return /^#[0-9a-f]{6}$/i.test(trimmed) ? trimmed.toLowerCase() : null;
}
`;

export default writeFieldValues;
