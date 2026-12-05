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
  /** The row numbers that would be created: what the dialog confirms. */
  validRows: number[];
  rejectedCount: number;
  rejected: ${RejectedRow}[];
  missingRequired: string[];
}

export type CommitResult =
  | { status: "committed" | "replayed"; outcome: ImportOutcome }
  /** No row passes validation: nothing was written. */
  | { status: "nothing-to-import"; validation: ${ImportValidation} }
  /** Revalidation accepts different rows than the user confirmed (data changed since the preview). */
  | { status: "changed"; validation: ${ImportValidation} };

export interface CommitDependencies {
  reader: ${ImportReader};
  findImportBatch<T>(requestId: string): Promise<{ model: string; outcome: T } | null>;
  runImportBatch<T>(requestId: string, model: string, work: (tx: ${ImportTransaction}) => Promise<T>): Promise<${ImportBatchResult}<T>>;
  createImportRecords(tx: ${ImportTransaction}, model: string, fields: ${ImportField}[], rows: ${ValidRow}[]): Promise<number>;
}

/**
 * Confirms an import: revalidates the file against the database as it is now, and writes the
 * accepted rows only if they are exactly the rows the user confirmed in the preview (\`accepted\`,
 * by row number). The records and the outcome commit in one transaction, once per request id; a
 * write failure rolls back the whole batch and is thrown as ImportWriteError.
 */
export async function commitImport(input: {
  requestId: string;
  model: string;
  fileName: string;
  file: ${ParsedImport};
  mappings: ${ImportMapping}[];
  accepted: number[];
  schema: ${ImportSchema};
  deps: CommitDependencies;
}): Promise<CommitResult> {
  const { requestId, model, fileName, file, mappings, accepted, schema, deps } = input;
  const validation = await ${validateImport}({ file, mappings, model, schema, reader: deps.reader });
  const confirmed = new Set(accepted);
  const sameRows = confirmed.size === validation.valid.length && validation.valid.every((row) => confirmed.has(row.number));

  if (validation.valid.length === 0 || !sameRows) {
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
 * The row numbers a client confirmed, from its "accepted" form field (a JSON array of numbers),
 * or null when the field is missing or malformed.
 */
export function parseAcceptedRows(raw: string | undefined): number[] | null {
  if (raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((n) => Number.isSafeInteger(n) && n > 0) ? (parsed as number[]) : null;
  } catch {
    return null;
  }
}
`;

export default writeImportCommit;
