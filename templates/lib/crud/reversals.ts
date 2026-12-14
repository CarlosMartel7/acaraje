import { code, imp } from "ts-poet";

const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const parseRecordId = imp("parseRecordId@@/lib/crud/record-ids");
const planDuplication = imp("planDuplication@@/lib/crud/duplication");
const recordVersion = imp("recordVersion@@/lib/crud/duplication");
const isCredentialField = imp("isCredentialField@@/lib/crud/duplication");
const DuplicationPlan = imp("t:DuplicationPlan@@/lib/crud/duplication");
const AuditContext = imp("t:AuditContext@@/lib/audit/context");
const FieldIssue = imp("t:FieldIssue@@/lib/crud/field-values");
const prepareMappedFields = imp("prepareMappedFields@@/lib/crud/field-writes");
const FieldValidationError = imp("FieldValidationError@@/lib/crud/field-writes");

// Written to lib/crud/reversals.ts: Record Restoration's server-side inverse of one record's
// change, which both ORMs run against the small store each adapter (lib/crud/prisma-reversals.ts
// or kysely-reversals.ts) provides inside one audited transaction. Server-only in practice, but
// free of Node and ORM imports, like lib/crud/duplicate-records.ts.
const writeReversals = () => code`
/** The panel action a reversal is recorded with: Restore from Record History, Undo from a toast. */
export type ReversalAction = "Restore" | "Undo";

/**
 * What a reversal writes, as the project's client takes it (Prisma field names and values, or a
 * pure-SQL table's columns):
 *   UPDATE  restores prior values of an edit, on the record as it is now
 *   DELETE  removes a record that was created
 *   INSERT  recreates a deleted record with its original key and values
 */
export type ReversalWrite =
  | { operation: "UPDATE"; values: Record<string, unknown> }
  | { operation: "DELETE" }
  | { operation: "INSERT"; values: Record<string, unknown> };

export interface ReversalRequest {
  model: string;
  /** The record's id as text (a URL segment, a tRPC input, the original change's key). */
  id: string;
  action: ReversalAction;
  write: ReversalWrite;
  /**
   * UPDATE and DELETE: recordVersion() of the record as the admin reviewed it (Restore) or as the
   * original change left it (Undo). The reversal stops if the record no longer has it.
   */
  expectedVersion?: string;
  /** The event the reversal reverses, when known: recorded as its audit events' originalEventId. */
  originalEventId?: number | null;
  /** The verified account reversing the change; a reversal never runs without one. */
  actor: string | null;
}

export interface ReversalOutcome {
  model: string;
  id: string;
  action: ReversalAction;
  /** The database operation the reversal ran. */
  operation: ReversalWrite["operation"];
  /** The record as stored afterwards; null after a DELETE. */
  record: Record<string, unknown> | null;
}

/**
 * Why a reversal was refused. Nothing was changed in any case.
 *   unauthorized       no verified account
 *   unknown-model      not one of the panel's models
 *   unavailable        the model's records can't be reversed (no single key), or the write would
 *                      change the record's key
 *   sensitive          the write needs a credential or binary value, which the panel never keeps
 *   missing            the record no longer exists
 *   changed            the record changed since it was reviewed or since the original change
 *   key-in-use         a record already has the key a deleted record would be recreated with
 *   related-records    other records refer to the record, so removing it would affect them
 *   missing-reference  a value refers to a record that no longer exists
 *   constraint         the database refused the write (a unique value is taken)
 *   invalid            a value doesn't pass the panel's own checks (mapped fields)
 */
export type ReversalRefusal =
  | "unauthorized"
  | "unknown-model"
  | "unavailable"
  | "sensitive"
  | "missing"
  | "changed"
  | "key-in-use"
  | "related-records"
  | "missing-reference"
  | "constraint"
  | "invalid";

const STATUS: Record<ReversalRefusal, 403 | 404 | 409 | 422> = {
  unauthorized: 403,
  "unknown-model": 404,
  unavailable: 422,
  sensitive: 422,
  missing: 404,
  changed: 409,
  "key-in-use": 409,
  "related-records": 409,
  "missing-reference": 409,
  constraint: 409,
  invalid: 422,
};

const TRPC_CODE = {
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  422: "UNPROCESSABLE_CONTENT",
  503: "SERVICE_UNAVAILABLE",
} as const;

/** A refused reversal, with the HTTP status and tRPC code to report it with. Its message is safe to show. */
export class ReversalError extends Error {
  readonly status: 403 | 404 | 409 | 422 | 503;
  readonly trpcCode: (typeof TRPC_CODE)[keyof typeof TRPC_CODE];

  constructor(
    readonly reason: ReversalRefusal,
    message: string,
    readonly fieldIssues: ${FieldIssue}[] = [],
    status?: 503,
  ) {
    super(message);
    this.name = "ReversalError";
    this.status = status ?? STATUS[reason];
    this.trpcCode = TRPC_CODE[this.status];
  }
}

/** What one adapter does inside the reversal's transaction. \`id\` is the key as the client compares it. */
export interface ReversalStore {
  /** Reads the version protected by this transaction until the inverse finishes. */
  read(keyColumn: string, id: unknown): Promise<Record<string, unknown> | null>;
  update(keyColumn: string, id: unknown, values: Record<string, unknown>): Promise<Record<string, unknown>>;
  remove(keyColumn: string, id: unknown): Promise<void>;
  insert(keyColumn: string, values: Record<string, unknown>): Promise<Record<string, unknown>>;
  referenceExists(model: string, column: string, value: unknown): Promise<boolean>;
  /** The relations whose records refer to \`record\`, named as the schema names them. */
  referringRelations(keyColumn: string, id: unknown, record: Record<string, unknown>): Promise<string[]>;
}

export interface ReversalOptions {
  /** Runs the work in one transaction carrying \`audit\` to the triggers, rolled back if it throws. */
  transaction<T>(audit: ${AuditContext}, work: (store: ReversalStore) => Promise<T>): Promise<T>;
  /** Classifies a database error, so constraint failures get an actionable message. */
  describeError(err: unknown): { kind: "unique" | "reference"; detail?: string } | null;
}

/** A model whose records a reversal can address: one key column, read from lib/parsed-schema.ts. */
export interface ReversalModel {
  name: string;
  keyColumn: string;
  keyType: string;
  plan: ${DuplicationPlan};
  /** Columns whose values the panel never keeps: credentials and binary data. */
  sensitive: Set<string>;
  /** Fields the schema declares are recalculated on update. */
  recalculated: Set<string>;
}

function recalculatedOnUpdate(field: PrismaSchema.PrismaField): boolean {
  const definition = field.rawLine ?? "";
  return field.attributes.includes("@updatedAt") ||
    /\\bAS\\s*\\(/i.test(definition) ||
    /\\bON\\s+UPDATE\\s+(?:CURRENT_TIMESTAMP|NOW|LOCALTIME|LOCALTIMESTAMP)\\b/i.test(definition);
}

/** A Prisma field's physical column name. */
export function auditColumnOf(field: PrismaSchema.PrismaField): string {
  for (const attribute of field.attributes) {
    const mapped = attribute.match(/^@map\\("([^"]+)"\\)$/);
    if (mapped) return mapped[1];
  }
  return field.name;
}

// Binary columns, which audit events never capture (src/audit/triggers.ts).
const BINARY_TYPE = /^(bytes|bytea|blob|tinyblob|mediumblob|longblob|binary|varbinary)\\b/i;

/** The model a reversal addresses, or why its records can't be reversed. */
export function reversalModel(name: string): { ok: true; model: ReversalModel } | { ok: false; error: ReversalError } {
  const model = ${parsedSchema}.models.find((candidate) => candidate.name === name);
  const plan = model ? ${planDuplication}(${parsedSchema}, model.name) : null;
  if (!model || !plan) return { ok: false, error: new ReversalError("unknown-model", "No such model in this panel") };
  const keys = model.fields.filter((field) => field.isId);
  const composite = model.indexes.some((index) => /^@@id\\(|^PRIMARY\\s+KEY\\s*\\([^)]*,/i.test(index));
  if (keys.length !== 1 || composite) {
    const reason = keys.length === 0 && !composite ? "it has no primary key" : "its primary key spans several columns";
    return { ok: false, error: new ReversalError("unavailable", "Changes to " + name + " records can't be reversed: " + reason + ".") };
  }
  const sensitive = new Set(
    model.fields.filter((field) => !field.isList && (${isCredentialField}(field) || BINARY_TYPE.test(field.type))).map((field) => field.name),
  );
  const recalculated = new Set(model.fields.filter(recalculatedOnUpdate).map((field) => field.name));
  return { ok: true, model: { name: model.name, keyColumn: keys[0].name, keyType: keys[0].type, plan, sensitive, recalculated } };
}

/** Both API layers use JSON. Keep exact integers as strings in the returned record. */
export function reversalResponse(outcome: ReversalOutcome): ReversalOutcome {
  return {
    ...outcome,
    record: JSON.parse(JSON.stringify(outcome.record, (_key, value) => typeof value === "bigint" ? String(value) : value)),
  };
}

/**
 * The key as the client compares it, with the CRUD routes' rule (lib/crud/record-ids.ts): Prisma
 * matches an Int or BigInt key only as a number or bigint. Null when the text can't be a key.
 */
export function reversalKey(model: ReversalModel, id: string): string | number | bigint | null {
  const type = model.keyType;
  if (type === "Int") return ${parseRecordId}(id, "int");
  if (type === "BigInt") return ${parseRecordId}(id, "bigint");
  return ${parseRecordId}(id, "string");
}

const label = (model: ReversalModel) => "This " + model.name + " record";

/** Refuses values that aren't the model's columns, change its key, or need a sensitive value. */
function checkValues(model: ReversalModel, write: ReversalWrite): void {
  if (write.operation === "DELETE") return;
  const columns = new Set(model.plan.columns.map((column) => column.key));
  for (const [name, value] of Object.entries(write.values)) {
    if (!columns.has(name)) throw new ReversalError("invalid", name + " isn't a column of " + model.name);
    if (write.operation === "UPDATE" && name === model.keyColumn) {
      throw new ReversalError("unavailable", "A change of a record's key can't be reversed.");
    }
    // An update would write the value whatever it is; a recreated record only needs one that isn't empty.
    if (model.sensitive.has(name) && (write.operation === "UPDATE" || (value !== null && value !== undefined))) {
      throw new ReversalError("sensitive", "This change can't be reversed: it would need the value of " + name + ", which the panel never keeps.");
    }
  }
}

/** Every value that refers to another record still finds it. */
async function checkReferences(model: ReversalModel, store: ReversalStore, values: Record<string, unknown>): Promise<void> {
  for (const column of model.plan.columns) {
    const ref = column.reference;
    const value = values[column.key];
    if (!ref?.target || !ref.targetColumn || value === null || value === undefined) continue;
    if (!(await store.referenceExists(ref.target, ref.targetColumn, value))) {
      throw new ReversalError("missing-reference", column.key + " refers to a " + ref.target + " that no longer exists, so this change can't be reversed.");
    }
  }
}

/**
 * Reverses one change of one record, all or nothing. Inside one transaction carrying the reversal's
 * audit context (Restore or Undo, the verified actor, the original event), it rereads the record
 * and stops if it changed (UPDATE, DELETE) or if its key is taken (INSERT), checks related records
 * and references against the database as it is now, runs the panel's mapped-field checks, and
 * writes the inverse. Any refusal or failure, including the audit event's, rolls everything back.
 */
export async function reverseChange(request: ReversalRequest, options: ReversalOptions): Promise<ReversalOutcome> {
  if (!request.actor) throw new ReversalError("unauthorized", "Sign in again to reverse changes.");
  const found = reversalModel(request.model);
  if (!found.ok) throw found.error;
  const model = found.model;
  const { write } = request;
  checkValues(model, write);
  if (write.operation !== "INSERT" && !request.expectedVersion) {
    throw new ReversalError("changed", label(model) + " has to be reviewed before this change is reversed.");
  }
  const key = reversalKey(model, request.id);
  const missing = () => new ReversalError("missing", label(model) + " no longer exists.");
  const changed = () =>
    new ReversalError("changed", label(model) + " changed since " + (request.action === "Undo" ? "that change" : "you reviewed it") + ", so nothing was reversed.");
  const audit: ${AuditContext} = { action: request.action, actor: request.actor, originalEventId: request.originalEventId ?? null };

  try {
    return await options.transaction(audit, async (store) => {
      if (key === null) throw missing();
      const current = await store.read(model.keyColumn, key);
      const outcome = (record: Record<string, unknown> | null): ReversalOutcome => ({
        model: model.name,
        id: request.id,
        action: request.action,
        operation: write.operation,
        record,
      });

      if (write.operation === "INSERT") {
        if (current) throw new ReversalError("key-in-use", "Another " + model.name + " record already has this key, so the deleted record can't be recreated.");
        await checkReferences(model, store, write.values);
        const values = { ...write.values, ...(await ${prepareMappedFields}(model.name, write.values, { action: "create" })) };
        return outcome(await store.insert(model.keyColumn, values));
      }

      if (!current) throw missing();
      if (${recordVersion}(current) !== request.expectedVersion) throw changed();

      if (write.operation === "DELETE") {
        const related = await store.referringRelations(model.keyColumn, key, current);
        if (related.length > 0) {
          throw new ReversalError(
            "related-records",
            label(model) + " can't be removed: other records refer to it (" + related.join(", ") + "). Nothing was changed.",
          );
        }
        await store.remove(model.keyColumn, key);
        return outcome(null);
      }

      await checkReferences(model, store, write.values);
      const mapped = await ${prepareMappedFields}(model.name, write.values, { action: "update", readCurrent: async () => current });
      return outcome(await store.update(model.keyColumn, key, { ...write.values, ...mapped }));
    });
  } catch (err) {
    if (err instanceof ReversalError) throw err;
    if (err instanceof ${FieldValidationError}) {
      throw new ReversalError("invalid", "This change can't be reversed: " + err.message, err.fieldIssues, err.status === 503 ? 503 : undefined);
    }
    const described = options.describeError(err);
    if (described?.kind === "unique") {
      throw new ReversalError(
        "constraint",
        "Another record already uses a unique value" + (described.detail ? " (" + described.detail + ")" : "") + " this change would restore. Nothing was changed.",
      );
    }
    if (described?.kind === "reference") {
      throw new ReversalError(
        "missing-reference",
        "A value refers to a record that no longer exists" + (described.detail ? " (" + described.detail + ")" : "") + ". Nothing was changed.",
      );
    }
    throw err;
  }
}
`;

export default writeReversals;
