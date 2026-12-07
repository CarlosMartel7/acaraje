import { code, imp } from "ts-poet";

const ImportField = imp("t:ImportField@@/lib/import/metadata");
const SkippedColumn = imp("t:SkippedColumn@@/lib/import/metadata");
const ImportLimits = imp("t:ImportLimits@@/lib/import/parse");
const ImportFormat = imp("t:ImportFormat@@/lib/import/parse");
const ImportRow = imp("t:ImportRow@@/lib/import/parse");
const formatBytes = imp("formatBytes@@/lib/import/parse");
const ImportMapping = imp("t:ImportMapping@@/lib/import/mapping");
const ImportMappingTarget = imp("t:ImportMappingTarget@@/lib/import/mapping");
const ImportSuggestion = imp("t:ImportSuggestion@@/lib/import/mapping");
const RejectedRow = imp("t:RejectedRow@@/lib/import/validate");
const ImportOutcome = imp("t:ImportOutcome@@/lib/import/commit");
const ImportValidationSummary = imp("t:ImportValidationSummary@@/lib/import/commit");

// Written to lib/import/client.ts: the import dialog's side of the import routes. It holds every
// decision the dialog makes (what to send, what a response means, what to show), so the component
// only renders, and tests can run these rules without a browser. Imports nothing server-only.
const writeImportClient = () => code`
/** GET /api/import/<Model>: whether the table's Import action is available, before a file is chosen. */
export interface ImportInfo {
  model: string;
  importable: boolean;
  reason: string | null;
  fields: ${ImportField}[];
  skipped: ${SkippedColumn}[];
  limits: ${ImportLimits};
  /** For Prisma panels whose schema doesn't declare the ledger model yet: the model to add. */
  ledgerSetup: string | null;
  /** Identifies the signed-in session (see recentImport). */
  sessionKey: string;
}

/** POST /api/import/<Model>/preview: what importing the file would do. */
export interface ImportPreview {
  model: string;
  fileName: string;
  format: ${ImportFormat};
  rowLabel: "Row" | "Record";
  rowCount: number;
  columns: string[];
  sampleRows: ${ImportRow}[];
  mappings: ${ImportSuggestion}[];
  fields: ${ImportField}[];
  skipped: ${SkippedColumn}[];
  limits: ${ImportLimits};
  validation: ${ImportValidationSummary};
  /** Identifies this preview; confirming sends it back, so only what was reviewed is written. */
  previewToken: string;
}

/** A route's answer: its JSON body, or why there is none to use. */
export type ImportResponse<T> =
  | { ok: true; status: number; body: T }
  | { ok: false; status: number; error: string; code?: string; body: Record<string, any> };

const UNREACHABLE = "The server couldn't be reached. Check your connection and try again.";

async function send<T>(url: string, init?: RequestInit): Promise<ImportResponse<T>> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, credentials: "same-origin" });
  } catch {
    // Status 0: no response at all, so a confirmation may or may not have committed.
    return { ok: false, status: 0, error: UNREACHABLE, body: {} };
  }
  let body: any = {};
  try {
    body = await res.json();
  } catch {
    body = {};
  }
  if (res.ok) return { ok: true, status: res.status, body: body as T };
  const error = typeof body?.error === "string" && body.error ? body.error : \`The request failed (HTTP \${res.status}).\`;
  return { ok: false, status: res.status, error, code: typeof body?.code === "string" ? body.code : undefined, body };
}

const base = (model: string) => \`/api/import/\${encodeURIComponent(model)}\`;

function uploadForm(file: File, fields: Record<string, unknown>): FormData {
  const form = new FormData();
  form.set("file", file, file.name);
  // Text fields go as they are (the previewToken); anything else as JSON (the mappings).
  for (const [name, value] of Object.entries(fields)) form.set(name, typeof value === "string" ? value : JSON.stringify(value));
  return form;
}

export function fetchImportInfo(model: string): Promise<ImportResponse<ImportInfo>> {
  return send<ImportInfo>(base(model), { cache: "no-store" });
}

/** Previews \`file\`: with suggested mappings, or with the ones the user edited. */
export function requestImportPreview(model: string, file: File, mappings?: ${ImportMapping}[]): Promise<ImportResponse<ImportPreview>> {
  return send<ImportPreview>(\`\${base(model)}/preview\`, {
    method: "POST",
    body: uploadForm(file, mappings ? { mappings: toMappings(mappings) } : {}),
  });
}

/**
 * Confirms a preview: send the file the preview was made from with that preview's mappings and
 * previewToken. The server writes only if they still describe the reviewed preview. \`requestId\`
 * identifies this confirmation: a retry must send the same one, so it returns the committed
 * outcome instead of importing twice.
 */
export function requestImportCommit(
  model: string,
  file: File,
  preview: Pick<ImportPreview, "mappings" | "previewToken">,
  requestId: string,
): Promise<ImportResponse<{ status: "committed" | "replayed"; outcome: ${ImportOutcome} }>> {
  return send(\`\${base(model)}/commit\`, {
    method: "POST",
    headers: { "Idempotency-Key": requestId },
    body: uploadForm(file, { mappings: toMappings(preview.mappings), preview: preview.previewToken }),
  });
}

/**
 * Keeps only the newest of overlapping requests: \`next()\` starts one and returns a check that
 * stays true until another starts. A preview that answers after a newer one was requested (another
 * file chosen, the mappings edited) is dropped instead of replacing what the user now sees.
 */
export function latestRequest(): { next(): () => boolean } {
  let current = 0;
  return {
    next() {
      const ticket = ++current;
      return () => ticket === current;
    },
  };
}

/** Mappings as the routes take them (a suggestion's note is the dialog's to show, not to send). */
function toMappings(mappings: ${ImportMapping}[]): ${ImportMapping}[] {
  return mappings.map(({ column, target }) => ({ column, target }));
}

/** A new confirmation's request id, in the format the ledger accepts (a UUID). */
export function newImportRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** "CSV or JSON, up to 2 MB and 10,000 rows." */
export function describeLimits(limits: ${ImportLimits}): string {
  return \`CSV or JSON, up to \${${formatBytes}(limits.maxBytes)} and \${limits.maxRows.toLocaleString("en-US")} rows.\`;
}

/** A mapping target as a select option's value; "" ignores the column. */
export function targetKey(target: ${ImportMappingTarget} | null): string {
  if (!target) return "";
  return target.via === undefined ? target.field : \`\${target.field}\\u0000\${target.via}\`;
}

export function targetFromKey(key: string): ${ImportMappingTarget} | null {
  if (!key) return null;
  const [field, via] = key.split("\\u0000");
  return via === undefined ? { field } : { field, via };
}

/**
 * Every target a file column can be mapped to: each writable column, and each foreign key by one
 * of its related model's unique columns ("Seller (by email)").
 */
export function targetOptions(fields: ${ImportField}[]): { key: string; label: string }[] {
  const options: { key: string; label: string }[] = [];
  for (const field of fields) {
    options.push({ key: targetKey({ field: field.name }), label: field.required ? \`\${field.label} (required)\` : field.label });
    for (const via of field.relation?.lookupFields ?? []) {
      options.push({ key: targetKey({ field: field.name, via }), label: \`\${field.label} (by \${via})\` });
    }
  }
  return options;
}

/** Points \`column\` at \`target\`, unmapping any other column that pointed at the same target. */
export function remap(mappings: ${ImportSuggestion}[], column: string, target: ${ImportMappingTarget} | null): ${ImportMapping}[] {
  const key = targetKey(target);
  return mappings.map((m) => {
    if (m.column === column) return { column, target };
    if (key && targetKey(m.target) === key) return { column: m.column, target: null };
    return { column: m.column, target: m.target };
  });
}

const plural = (count: number, word: string) => \`\${count.toLocaleString("en-US")} \${word.toLowerCase()}\${count === 1 ? "" : "s"}\`;

/** The confirm button: the dialog only confirms the rows that passed validation. */
export function confirmAction(preview: ImportPreview): { enabled: boolean; label: string; note: string } {
  const { validCount, rejectedCount } = preview.validation;
  if (validCount === 0) {
    return {
      enabled: false,
      label: "Nothing to import",
      note: \`No \${preview.rowLabel.toLowerCase()} can be imported. Fix the file or the mappings and preview again.\`,
    };
  }
  return {
    enabled: true,
    label: \`Import \${plural(validCount, preview.rowLabel)}\`,
    note:
      rejectedCount === 0
        ? \`Every \${preview.rowLabel.toLowerCase()} will be created in \${preview.model}.\`
        : \`Only the \${plural(validCount, "valid " + preview.rowLabel)} will be created in \${preview.model}; the \${plural(rejectedCount, "rejected " + preview.rowLabel)} will be skipped.\`,
  };
}

/** A rejected row as the dialog lists it: its number, then each affected column and reason. */
export interface RejectedRowView {
  key: number;
  title: string;
  issues: { field: string | null; column: string | null; message: string }[];
}

export function rejectedRowViews(rejected: ${RejectedRow}[], fields: ${ImportField}[], rowLabel: string): RejectedRowView[] {
  const labels = new Map(fields.map((f) => [f.name, f.label]));
  const label = (field: string) =>
    field
      .split(", ")
      .map((name) => labels.get(name) ?? name)
      .join(" + ");
  return rejected.map((row) => ({
    key: row.number,
    title: \`\${rowLabel} \${row.number}\`,
    issues: row.issues.map((issue) => ({
      field: issue.field ? label(issue.field) : null,
      column: issue.column ?? null,
      message: issue.message,
    })),
  }));
}

/** What the result step says about a confirmed import. */
export function outcomeSummary(outcome: ${ImportOutcome}): { headline: string; detail: string } {
  const skipped = outcome.skipped.length;
  return {
    headline: \`Created \${plural(outcome.created, "record")} in \${outcome.model}\`,
    detail:
      skipped === 0
        ? \`Every \${outcome.rowLabel.toLowerCase()} of \${outcome.fileName} was imported.\`
        : \`\${plural(skipped, outcome.rowLabel)} of \${outcome.fileName} skipped, listed below. Nothing else was changed.\`,
  };
}

/** What the dialog shows, and lets the user do, when a confirmation doesn't commit. */
export interface CommitFailureView {
  title: string;
  message: string;
  /** Resend the same confirmation (same request id): safe whether or not it committed. */
  canRetry: boolean;
  /** Go back to the preview, revalidated, to review and confirm again with a new request id. */
  canReview: boolean;
  /** The Prisma model to add first, for LEDGER_SETUP. */
  setup: string | null;
}

export function commitFailureView(res: Extract<ImportResponse<unknown>, { ok: false }>): CommitFailureView {
  const view = (title: string, extra: Partial<CommitFailureView> = {}): CommitFailureView => ({
    title,
    message: res.error,
    canRetry: false,
    canReview: false,
    setup: null,
    ...extra,
  });
  if (res.status === 0 || res.status >= 500) {
    return view("The import may not have finished", {
      message: \`\${res.error} Trying again is safe: if it was saved, you'll see its result and nothing is imported twice.\`,
      canRetry: true,
    });
  }
  if (res.status === 401) return view("Your session has ended", { message: "Sign in again, then import the file again. Nothing was written." });
  switch (res.code) {
    case "WRITE_FAILED":
      return view("Import rolled back", { canReview: true });
    case "PREVIEW_CHANGED":
      return view("This isn't the preview you reviewed", { canReview: true });
    case "NOTHING_TO_IMPORT":
      return view("The data changed since the preview", { canReview: true });
    case "LEDGER_SETUP":
      return view("Data Import needs one-time setup", { setup: typeof res.body.setup === "string" ? res.body.setup : null });
    default:
      return view("The import didn't go through", { canReview: true });
  }
}

/** How long a successful import's file name keeps warning about a repeat upload. */
export const RECENT_IMPORT_MS = 24 * 60 * 60 * 1000;
const RECENT_IMPORTS_KEY = "acaraje:recent-imports";

interface RecentImportEntry {
  session: string;
  fileName: string;
  model: string;
  importedAt: number;
}

/** The part of the Web Storage API the warning uses (localStorage in the panel). */
export type RecentImportStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * The entries still in force for \`session\`: entries of other sessions and expired ones are
 * dropped. Unreadable storage (disabled, full, or edited by hand) holds none.
 */
function liveEntries(storage: RecentImportStorage, session: string, now: number): RecentImportEntry[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(RECENT_IMPORTS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is RecentImportEntry =>
        e && e.session === session && typeof e.fileName === "string" && typeof e.model === "string" &&
        typeof e.importedAt === "number" && now - e.importedAt < RECENT_IMPORT_MS && e.importedAt <= now,
    );
  } catch {
    return [];
  }
}

/**
 * Remembers that \`fileName\` was imported into \`model\` in this session. Call it only after a
 * confirmation succeeded: previews and failed imports don't count.
 */
export function rememberImportedFile(storage: RecentImportStorage, session: string, fileName: string, model: string, now = Date.now()): void {
  const entries = liveEntries(storage, session, now).filter((e) => e.fileName !== fileName);
  entries.push({ session, fileName, model, importedAt: now });
  try {
    storage.setItem(RECENT_IMPORTS_KEY, JSON.stringify(entries));
  } catch {
    // Storage unavailable: the warning is advisory, so the import itself is unaffected.
  }
}

/**
 * An advisory warning when \`fileName\` was successfully imported in this session within the last
 * 24 hours, or null. It never blocks: the user may import the file again.
 */
export function recentImportWarning(storage: RecentImportStorage, session: string, fileName: string, now = Date.now()): string | null {
  const entry = liveEntries(storage, session, now).find((e) => e.fileName === fileName);
  if (!entry) return null;
  const minutes = Math.max(1, Math.round((now - entry.importedAt) / 60000));
  const ago = minutes < 60 ? \`\${minutes} minute\${minutes === 1 ? "" : "s"}\` : \`\${Math.round(minutes / 60)} hour\${Math.round(minutes / 60) === 1 ? "" : "s"}\`;
  return \`A file named \${fileName} was imported into \${entry.model} \${ago} ago. Importing it again may create duplicate records; continue only if that's intended.\`;
}

/** The browser's localStorage, or null where it can't be used (private modes can throw on access). */
export function browserStorage(): RecentImportStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A file value as the sample table shows it. */
export function displayValue(value: unknown): string {
  if (value === undefined) return "";
  if (value === null) return "null";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** A sample row's cell as the table shows it: a JSON number exactly as the file wrote it. */
export function displayCell(row: ${ImportRow}, column: string): string {
  return row.numberText?.[column] ?? displayValue(row.values[column]);
}
`;

export default writeImportClient;
