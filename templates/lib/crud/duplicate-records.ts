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
const parseRecordId = imp("parseRecordId@@/lib/crud/record-ids");

// Written to lib/crud/duplicate-records.ts: the duplication workflow both ORMs run, against the
// small store each adapter (lib/crud/prisma-duplication.ts or kysely-duplication.ts) provides
// inside one transaction. Server-only in practice, but free of Node and ORM imports.
const writeDuplicateRecords = () => code`

/** What a duplicate request carries: one batch of copies of one record. */
export interface DuplicateRequest {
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
  /** Primary keys of the copies, when the database reports them. A BigInt key is given as its
   *  digits, since JSON numbers would lose its precision. */
  ids: unknown[];
}

/** A duplication that can't go ahead, with the HTTP status and tRPC code to report it with. */
export class DuplicationError extends Error {
  readonly status: 400 | 404 | 409;
  readonly trpcCode: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT";
  readonly issues: ${DuplicationIssue}[];

  constructor(status: 400 | 404 | 409, message: string, issues: ${DuplicationIssue}[] = []) {
    super(message);
    this.name = "DuplicationError";
    this.status = status;
    this.trpcCode = ({ 400: "BAD_REQUEST", 404: "NOT_FOUND", 409: "CONFLICT" } as const)[status];
    this.issues = issues;
  }
}

/** What one adapter does inside the duplication's transaction. */
export interface DuplicateStore {
  readSource(keyColumn: string, id: string | number | bigint): Promise<Record<string, unknown> | null>;
  referenceExists(model: string, column: string, value: unknown): Promise<boolean>;
  /** Creates one copy through the ordinary insert; returns the created row (at least its key, when known). */
  insert(values: Record<string, unknown>, keyColumn: string): Promise<Record<string, unknown>>;
}

export interface DuplicateRecordOptions {
  model: string;
  sourceId: string;
  request: unknown;
  /** Runs the work in one database transaction, rolled back if it throws. */
  transaction<T>(work: (store: DuplicateStore) => Promise<T>): Promise<T>;
  /** Classifies a database error, so constraint failures get an actionable message. */
  describeError(err: unknown): { kind: "unique" | "reference"; detail?: string } | null;
}

export function parseDuplicateRequest(input: unknown): DuplicateRequest {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const copies = ${parseCopies}(body.copies);
  if (!copies.ok) throw new DuplicationError(400, copies.error);
  if (typeof body.sourceVersion !== "string" || body.sourceVersion === "") {
    throw new DuplicationError(400, "A duplication needs the version of the record it copies");
  }
  if (body.values !== undefined && (body.values === null || typeof body.values !== "object" || Array.isArray(body.values))) {
    throw new DuplicationError(400, "values must be an object of column values");
  }
  return {
    copies: copies.value,
    sourceVersion: body.sourceVersion,
    ...(body.values !== undefined ? { values: body.values as Record<string, unknown> } : {}),
  };
}

function keyColumnOf(plan: ${DuplicationPlan}): string {
  return plan.columns.find((c) => c.omitReason === "primary-key")?.key ?? "id";
}

/**
 * The source's key as the database compares it, with the same rule as the CRUD routes
 * (lib/crud/record-ids.ts). Ids arrive as text (URL segment, tRPC input), and Prisma only matches
 * an Int or BigInt key given as a number or bigint. Null when the text can't be such a key, so no
 * record can match.
 */
function parseKey(id: string, type: string | undefined): string | number | bigint | null {
  if (type === "Int") return ${parseRecordId}(id, "int");
  if (type === "BigInt") return ${parseRecordId}(id, "bigint");
  return ${parseRecordId}(id, "string");
}

const jsonSafe = (value: unknown) => (typeof value === "bigint" ? value.toString() : value);

/**
 * Duplicates one record into a batch of copies, all or nothing. Inside one transaction it rereads
 * the source and stops if it changed since the user started duplicating, builds the values (the
 * prefill for direct duplication, the submitted form for Edit before), validates the batch and
 * every reference, and creates each copy through the ordinary insert, so defaults and generators
 * run per copy. Any failure rolls back every copy.
 *
 * A request is not idempotent: sending it twice creates two batches. Retry protection needs a
 * durable record of completed batches, which is left for later rather than adding a table to the
 * project's schema.
 */
export async function duplicateRecord(options: DuplicateRecordOptions): Promise<DuplicateOutcome> {
  const { model, sourceId } = options;
  const request = parseDuplicateRequest(options.request);
  const plan = ${planDuplication}(${parsedSchema}, model);
  if (!plan) throw new DuplicationError(404, "Unknown model " + model);
  const keyColumn = keyColumnOf(plan);
  const keyType = ${parsedSchema}.models.find((m) => m.name === model)?.fields.find((f) => f.name === keyColumn)?.type;
  const key = parseKey(sourceId, keyType);
  const missing = () => new DuplicationError(404, "The " + model + " record to duplicate no longer exists");

  try {
    return await options.transaction(async (store) => {
      if (key === null) throw missing();
      const source = await store.readSource(keyColumn, key);
      if (!source) throw missing();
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
        if (created[keyColumn] !== undefined) ids.push(jsonSafe(created[keyColumn]));
      }

      return { model, sourceId, copies: request.copies, ids };
    });
  } catch (err) {
    if (err instanceof DuplicationError) throw err;
    const described = options.describeError(err);
    if (described?.kind === "unique") {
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
