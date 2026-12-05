import { code, imp } from "ts-poet";

const parseCopies = imp("parseCopies@@/lib/crud/duplication");
const planDuplication = imp("planDuplication@@/lib/crud/duplication");
const buildDuplicatePrefill = imp("buildDuplicatePrefill@@/lib/crud/duplication");
const pickDuplicateColumns = imp("pickDuplicateColumns@@/lib/crud/duplication");
const duplicationIssues = imp("duplicationIssues@@/lib/crud/duplication");
const recordVersion = imp("recordVersion@@/lib/crud/duplication");
const DuplicationPlan = imp("t:DuplicationPlan@@/lib/crud/duplication");
const DuplicationIssue = imp("t:DuplicationIssue@@/lib/crud/duplication");
const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");

/** The table that records each confirmed duplication, so a retried confirmation returns its outcome. */
export const DUPLICATION_LEDGER_TABLE = "AcarajeDuplications";

// Written to lib/crud/duplicate-records.ts: the duplication workflow both ORMs run, against the
// small store each adapter (lib/crud/prisma-duplication.ts or kysely-duplication.ts) provides
// inside one transaction. Server-only in practice, but free of Node and ORM imports.
const writeDuplicateRecords = () => code`

/** What a duplicate request carries: one confirmation of one batch. */
export interface DuplicateRequest {
  /** Chosen by the browser when duplication starts; the same confirmation never creates twice. */
  confirmation: string;
  copies: number;
  /** recordVersion() of the source as the user saw it. */
  sourceVersion: string;
  /** Edit before: the submitted create form, applied to every copy. Absent for direct duplication. */
  values?: Record<string, unknown>;
}

export interface DuplicateOutcome {
  model: string;
  sourceId: string;
  copies: number;
  /** Primary keys of the copies, when the database reports them. */
  ids: unknown[];
  /** True when this confirmation had already been committed and its original outcome is returned. */
  replayed: boolean;
}

/** A duplication that can't go ahead, with the HTTP status and tRPC code to report it with. */
export class DuplicationError extends Error {
  readonly status: 400 | 404 | 409 | 412;
  readonly trpcCode: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" | "PRECONDITION_FAILED";
  readonly issues: ${DuplicationIssue}[];

  constructor(status: 400 | 404 | 409 | 412, message: string, issues: ${DuplicationIssue}[] = []) {
    super(message);
    this.name = "DuplicationError";
    this.status = status;
    this.trpcCode = ({ 400: "BAD_REQUEST", 404: "NOT_FOUND", 409: "CONFLICT", 412: "PRECONDITION_FAILED" } as const)[status];
    this.issues = issues;
  }
}

export interface StoredDuplication {
  model: string;
  sourceId: string;
  outcome: string;
}

/** What one adapter does inside the duplication's transaction. */
export interface DuplicateStore {
  findOutcome(confirmation: string): Promise<StoredDuplication | null>;
  readSource(keyColumn: string, id: string): Promise<Record<string, unknown> | null>;
  referenceExists(model: string, column: string, value: unknown): Promise<boolean>;
  /** Creates one copy through the ordinary insert; returns the created row (at least its key, when known). */
  insert(values: Record<string, unknown>, keyColumn: string): Promise<Record<string, unknown>>;
  saveOutcome(confirmation: string, record: StoredDuplication): Promise<void>;
}

export interface DuplicateRecordOptions {
  model: string;
  sourceId: string;
  request: unknown;
  /** Null when the project has no ${DUPLICATION_LEDGER_TABLE} table: duplication then can't promise a safe retry. */
  ledger: { model: string } | null;
  /** Runs the work in one database transaction, rolled back if it throws. */
  transaction<T>(work: (store: DuplicateStore) => Promise<T>): Promise<T>;
  /** Reads a committed outcome outside the transaction (after a conflicting concurrent commit). */
  findOutcome(confirmation: string): Promise<StoredDuplication | null>;
  /** Classifies a database error, so constraint failures get an actionable message. */
  describeError(err: unknown): { kind: "unique" | "reference"; detail?: string } | null;
}

export const DUPLICATION_SETUP_MESSAGE =
  "Duplication needs the ${DUPLICATION_LEDGER_TABLE} table, which records each confirmed batch so a retry can't create it twice. " +
  "Add it to your schema (see the Acaraje README, \\"Record duplication\\"), apply the migration, and run acaraje update-schema.";

export function parseDuplicateRequest(input: unknown): DuplicateRequest {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (typeof body.confirmation !== "string" || body.confirmation.trim() === "" || body.confirmation.length > 100) {
    throw new DuplicationError(400, "A duplication needs a confirmation id (at most 100 characters)");
  }
  const copies = ${parseCopies}(body.copies);
  if (!copies.ok) throw new DuplicationError(400, copies.error);
  if (typeof body.sourceVersion !== "string" || body.sourceVersion === "") {
    throw new DuplicationError(400, "A duplication needs the version of the record it copies");
  }
  if (body.values !== undefined && (body.values === null || typeof body.values !== "object" || Array.isArray(body.values))) {
    throw new DuplicationError(400, "values must be an object of column values");
  }
  return {
    confirmation: body.confirmation,
    copies: copies.value,
    sourceVersion: body.sourceVersion,
    ...(body.values !== undefined ? { values: body.values as Record<string, unknown> } : {}),
  };
}

function keyColumnOf(plan: ${DuplicationPlan}): string {
  return plan.columns.find((c) => c.omitReason === "primary-key")?.key ?? "id";
}

function replay(stored: StoredDuplication, model: string, sourceId: string): DuplicateOutcome {
  if (stored.model !== model || stored.sourceId !== sourceId) {
    throw new DuplicationError(409, "This confirmation was already used for another duplication. Start the duplication again.");
  }
  return { ...(JSON.parse(stored.outcome) as Omit<DuplicateOutcome, "replayed">), replayed: true };
}

/**
 * Duplicates one record into a confirmed batch, all or nothing. Inside one transaction it returns
 * the original outcome if this confirmation was already committed, rereads the source and stops if
 * it changed since the user opened duplication, builds the values (the prefill for direct
 * duplication, the submitted form for Edit before), validates the batch and every reference, creates
 * each copy through the ordinary insert (so defaults and generators run per copy), and records the
 * outcome under the confirmation. Any failure rolls back every copy.
 */
export async function duplicateRecord(options: DuplicateRecordOptions): Promise<DuplicateOutcome> {
  const { model, sourceId } = options;
  const request = parseDuplicateRequest(options.request);
  if (!options.ledger) throw new DuplicationError(412, DUPLICATION_SETUP_MESSAGE);
  if (model === options.ledger.model) {
    throw new DuplicationError(400, "${DUPLICATION_LEDGER_TABLE} records the duplications themselves and can't be duplicated");
  }
  const plan = ${planDuplication}(${parsedSchema}, model);
  if (!plan) throw new DuplicationError(404, "Unknown model " + model);
  const keyColumn = keyColumnOf(plan);

  try {
    return await options.transaction(async (store) => {
      const stored = await store.findOutcome(request.confirmation);
      if (stored) return replay(stored, model, sourceId);

      const source = await store.readSource(keyColumn, sourceId);
      if (!source) throw new DuplicationError(404, "The " + model + " record to duplicate no longer exists");
      if (${recordVersion}(source) !== request.sourceVersion) {
        throw new DuplicationError(409, "This " + model + " record changed since you started duplicating it. Start again from the updated row.");
      }

      const values = request.values ? ${pickDuplicateColumns}(plan, request.values) : ${buildDuplicatePrefill}(plan, source);
      const issues = ${duplicationIssues}(plan, values, request.copies, source);
      if (issues.length > 0) throw new DuplicationError(400, issues.map((i) => i.message).join("; "), issues);

      for (const column of plan.columns) {
        const ref = column.reference;
        if (!ref?.target || !ref.targetColumn || values[column.key] === undefined) continue;
        if (!(await store.referenceExists(ref.target, ref.targetColumn, values[column.key]))) {
          throw new DuplicationError(400, column.key + " refers to a " + ref.target + " that doesn't exist. Choose another one with Edit before.");
        }
      }

      const ids: unknown[] = [];
      for (let i = 0; i < request.copies; i++) {
        const created = await store.insert({ ...values }, keyColumn);
        if (created[keyColumn] !== undefined) ids.push(created[keyColumn]);
      }

      const outcome = { model, sourceId, copies: request.copies, ids };
      await store.saveOutcome(request.confirmation, { model, sourceId, outcome: JSON.stringify(outcome) });
      return { ...outcome, replayed: false };
    });
  } catch (err) {
    if (err instanceof DuplicationError) throw err;
    const described = options.describeError(err);
    if (described?.kind === "unique") {
      // A concurrent request with the same confirmation may have committed first; its outcome is ours.
      const stored = await options.findOutcome(request.confirmation);
      if (stored) return replay(stored, model, sourceId);
      throw new DuplicationError(
        409,
        "A copy would repeat a unique value" + (described.detail ? " (" + described.detail + ")" : "") + ". Change it with Edit before, or reduce Copies to 1.",
      );
    }
    if (described?.kind === "reference") {
      throw new DuplicationError(400, "A referenced record doesn't exist" + (described.detail ? " (" + described.detail + ")" : "") + ". Choose another one with Edit before.");
    }
    throw err;
  }
}
`;

export default writeDuplicateRecords;
