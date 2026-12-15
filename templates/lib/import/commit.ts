import { code, imp } from "ts-poet";

const ImportSchema = imp("t:ImportSchema@@/lib/import/metadata");
const ImportField = imp("t:ImportField@@/lib/import/metadata");
const ParsedImport = imp("t:ParsedImport@@/lib/import/parse");
const ImportMapping = imp("t:ImportMapping@@/lib/import/mapping");
const ImportReader = imp("t:ImportReader@@/lib/import/store");
const validateImport = imp("validateImport@@/lib/import/validate");
const ImportValidation = imp("t:ImportValidation@@/lib/import/validate");
const RejectedRow = imp("t:RejectedRow@@/lib/import/validate");
const ValidRow = imp("t:ValidRow@@/lib/import/validate");
const ImportBatchResult = imp("t:ImportBatchResult@@/lib/import/ledger");
const ImportTransaction = imp("t:ImportTransaction@@/lib/import/ledger");

// Written to lib/import/commit.ts: confirming an import. The database access it needs is passed
// in (the generated store and ledger in the route, fakes or a test database in tests).
const writeImportCommit = () => code`
/** What a confirmed import did; stored with the batch, so a retry returns exactly this. */
export interface ImportOutcome {
  model: string;
  fileName: string;
  rowLabel: "Row" | "Record";
  rowCount: number;
  /** Records created: every accepted row. */
  created: number;
  /** Rows not imported, each with the reasons validation gave. */
  skipped: ${RejectedRow}[];
}

/** A validation as the dialog sees it. */
export interface ImportValidationSummary {
  validCount: number;
  /** The row numbers that would be created. */
  validRows: number[];
  rejectedCount: number;
  rejected: ${RejectedRow}[];
  missingRequired: string[];
}

export type CommitResult =
  | { status: "committed" | "replayed"; outcome: ImportOutcome }
  /** No row passes validation: nothing was written. */
  | { status: "nothing-to-import"; validation: ${ImportValidation} }
  /**
   * The confirmation doesn't match the reviewed preview: another file or other mappings were sent,
   * or revalidation now accepts different rows or values (the data changed since the preview).
   */
  | { status: "changed"; validation: ${ImportValidation} };

export interface CommitDependencies {
  reader: ${ImportReader};
  findImportBatch<T>(requestId: string): Promise<{ model: string; outcome: T } | null>;
  runImportBatch<T>(requestId: string, model: string, work: (tx: ${ImportTransaction}) => Promise<T>): Promise<${ImportBatchResult}<T>>;
  createImportRecords(tx: ${ImportTransaction}, model: string, fields: ${ImportField}[], rows: ${ValidRow}[]): Promise<number>;
}

/**
 * Identifies exactly what a preview showed: the file (its name and bytes), the mappings, and every
 * row that would be created with the values it would be created with. The preview returns it, and
 * a confirmation must send it back: confirming recomputes it from its own upload and revalidation,
 * so another file, other mappings, or data that changed in between (even with the same valid row
 * numbers) never pass as the preview the user reviewed.
 */
export async function importPreviewToken(input: {
  model: string;
  fileName: string;
  fileBytes: Uint8Array;
  mappings: ${ImportMapping}[];
  validation: ${ImportValidation};
}): Promise<string> {
  const { model, fileName, fileBytes, mappings, validation } = input;
  const reviewed = {
    model,
    fileName,
    file: await sha256(fileBytes),
    mappings: mappings.map(({ column, target }) => ({
      column,
      target: target ? { field: target.field, via: target.via ?? null } : null,
    })),
    valid: validation.valid.map((row) => [row.number, canonical(row.data)]),
  };
  return sha256(new TextEncoder().encode(JSON.stringify(reviewed)));
}

async function sha256(bytes: Uint8Array): Promise<string> {
  // Web Crypto types want an ArrayBuffer-backed view; uploads and encoded text always are.
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A value with its object keys sorted, so equal values serialize identically. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const object = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(object).sort().map((key) => [key, canonical(object[key])]));
  }
  return value;
}

/**
 * Confirms an import: revalidates the file against the database as it is now, and writes the
 * accepted rows only if the confirmation is exactly the preview the user reviewed (\`previewToken\`,
 * see importPreviewToken). The records and the outcome commit in one transaction, once per request
 * id; a write failure rolls back the whole batch and is thrown as ImportWriteError.
 */
export async function commitImport(input: {
  requestId: string;
  model: string;
  fileName: string;
  fileBytes: Uint8Array;
  file: ${ParsedImport};
  mappings: ${ImportMapping}[];
  previewToken: string;
  schema: ${ImportSchema};
  deps: CommitDependencies;
}): Promise<CommitResult> {
  const { requestId, model, fileName, fileBytes, file, mappings, previewToken, schema, deps } = input;
  const validation = await ${validateImport}({ file, mappings, model, schema, reader: deps.reader });
  const reviewed =
    validation.valid.length > 0 && (await importPreviewToken({ model, fileName, fileBytes, mappings, validation })) === previewToken;

  if (!reviewed) {
    // A concurrent confirmation of this same request may have committed after the caller checked
    // the ledger: its records now fail revalidation as existing. Its outcome is the answer.
    const committed = await deps.findImportBatch<ImportOutcome>(requestId);
    if (committed && committed.model === model) return { status: "replayed", outcome: committed.outcome };
    return { status: validation.valid.length === 0 ? "nothing-to-import" : "changed", validation };
  }

  const fields = schema.models[model].fields;
  const result = await deps.runImportBatch(requestId, model, async (tx): Promise<ImportOutcome> => {
    const created = await deps.createImportRecords(tx, model, fields, validation.valid);
    return { model, fileName, rowLabel: file.rowLabel, rowCount: file.rows.length, created, skipped: validation.rejected };
  });
  return { status: result.replayed ? "replayed" : "committed", outcome: result.outcome };
}

/** What the panel is shown of a validation: counts and rejected rows, never the valid rows' values. */
export function validationSummary(validation: ${ImportValidation}): ImportValidationSummary {
  return {
    validCount: validation.valid.length,
    validRows: validation.valid.map((row) => row.number),
    rejectedCount: validation.rejected.length,
    rejected: validation.rejected,
    missingRequired: validation.missingRequired,
  };
}

/**
 * The preview a client confirmed, from its "preview" form field (the previewToken the preview
 * returned, as plain text), or null when the field is missing or malformed.
 */
export function parsePreviewToken(raw: string | undefined): string | null {
  return raw !== undefined && /^[0-9a-f]{64}$/.test(raw) ? raw : null;
}
`;

export default writeImportCommit;
