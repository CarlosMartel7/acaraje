import { code, imp } from "ts-poet";

const AuditQuery = imp("t:AuditQuery@@/lib/audit/queries");
const readRecordEvent = imp("readRecordEvent@@/lib/audit/queries");
const auditRecordIdentity = imp("auditRecordIdentity@@/lib/audit/record-history");
const canonicalRecordKey = imp("canonicalRecordKey@@/lib/audit/record-history");
const restorePlan = imp("restorePlan@@/lib/audit/restore-plan");
const schemaModelName = imp("schemaModelName@@/lib/audit/restore-plan");
const RestoreField = imp("t:RestoreField@@/lib/audit/restore-plan");
const RestoreInput = imp("t:RestoreInput@@/lib/audit/restore-plan");
const RestoreConfirmInput = imp("t:RestoreConfirmInput@@/lib/audit/restore-plan");
const recordVersion = imp("recordVersion@@/lib/crud/duplication");
const reversalModel = imp("reversalModel@@/lib/crud/reversals");
const reversalKey = imp("reversalKey@@/lib/crud/reversals");
const ReversalError = imp("ReversalError@@/lib/crud/reversals");
const ReversalOutcome = imp("t:ReversalOutcome@@/lib/crud/reversals");
const reversalResponse = imp("reversalResponse@@/lib/crud/reversals");
const ReversalRefusal = imp("t:ReversalRefusal@@/lib/crud/reversals");

type Dialect = "postgresql" | "mysql" | "sqlite";

// How the project's client reads one record and runs a reversal.
function client(orm: "prisma" | "pure-sql", dialect: Dialect) {
  if (orm === "prisma") {
    const prisma = imp("prisma@@/lib/prisma");
    const reversePrismaChange = imp("reversePrismaChange@@/lib/crud/prisma-reversals");
    return {
      read: code`(${prisma} as any)[model.charAt(0).toLowerCase() + model.slice(1)].findUnique({ where: { [keyColumn]: key } })`,
      reverse: code`${reversePrismaChange}(${prisma}, request)`,
    };
  }
  const db = imp("db@@/lib/db");
  const reverseKyselyChange = imp("reverseKyselyChange@@/lib/crud/kysely-reversals");
  return {
    read: code`${db}.selectFrom(model).selectAll().where(keyColumn, "=", key).executeTakeFirst()`,
    reverse: code`${reverseKyselyChange}(${db}, request, ${JSON.stringify(dialect)})`,
  };
}

// A captured value (the event's JSON) as the project's client writes it to the field.
function clientValue(orm: "prisma" | "pure-sql") {
  if (orm === "pure-sql") {
    return code`
// Kysely passes values to the driver as they are, and every driver takes the captured JSON forms
// (text for exact numbers and date-times, 0/1 or true/false for booleans) for the column's type.
// A JSON column's object or array is written as its JSON text (node-postgres would turn an array
// into a PostgreSQL array literal); lib/crud/kysely-reversals.ts binds the rest for the database.
function clientValue(type: string, captured: unknown): unknown {
  if (captured !== null && typeof captured === "object" && /^jsonb?$/i.test(type.trim())) return JSON.stringify(captured);
  return captured;
}`;
  }
  return code`
// "2026-01-31 12:00:00", "2026-01-31T12:00:00.123": a date-time stored without a zone, which
// Prisma writes and reads as UTC.
const ZONELESS = /^(\\d{4}-\\d{2}-\\d{2})[ T](\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?)$/;

function instant(captured: unknown): Date {
  let date: Date | null = null;
  if (typeof captured === "number") date = new Date(captured);
  else if (typeof captured === "string") {
    const text = captured.trim();
    const zoneless = text.match(ZONELESS);
    if (/^-?\\d+$/.test(text)) date = new Date(Number(text));
    else if (zoneless) date = new Date(zoneless[1] + "T" + zoneless[2] + "Z");
    // A time of day (@db.Time), which Prisma keeps on 1970-01-01.
    else if (/^\\d{2}:\\d{2}/.test(text)) date = new Date("1970-01-01T" + text + "Z");
    else date = new Date(text);
  }
  if (!date || Number.isNaN(date.getTime())) throw new ${ReversalError}("invalid", "A captured date-time can't be read, so this edit can't be reverted.");
  return date;
}

// Prisma takes each type in its own form: the captured JSON keeps BigInt and Decimal as text,
// date-times as the database writes them, and MySQL and SQLite booleans as 0/1.
function clientValue(type: string, captured: unknown): unknown {
  if (captured === null) return null;
  switch (type) {
    case "DateTime":
      return instant(captured);
    case "BigInt":
      return BigInt(String(captured));
    case "Int":
    case "Float":
      return typeof captured === "number" ? captured : Number(captured);
    case "Decimal":
      return String(captured);
    case "Boolean":
      if (captured === 1 || captured === "1" || captured === "true") return true;
      if (captured === 0 || captured === "0" || captured === "false") return false;
      return captured;
    default:
      return captured;
  }
}`;
}

/**
 * lib/audit/restore.ts: Record History's Revert, for the project's client. The preview shows the
 * record's current values next to the values an eligible edit restores; the confirmed revert
 * rebuilds that plan from the event on the server (never from the browser) and runs it through
 * lib/crud/reversals.ts as a Restore, linked to the edit's event, stopping if the record changed
 * since the admin reviewed it.
 */
export const writeAuditRestore = (orm: "prisma" | "pure-sql", dialect: Dialect) => {
  const { read, reverse } = client(orm, dialect);
  return code`
/** One field of the review: the record's current value and the one the revert restores. */
export interface RestorePreviewField {
  field: string;
  column: string;
  type: string;
  /** The current value, as the record's JSON gives it. */
  current: unknown;
  /** The value captured before the edit, as the timeline shows it. */
  restored: unknown;
}

export interface RestorePreview {
  eventId: number;
  /** The record's version as reviewed: send it back to confirm. */
  version: string;
  fields: RestorePreviewField[];
}

/** An answer, or why there is none. \`reason\` names a refused reversal (lib/crud/reversals.ts). */
export type RestoreResult<T> = { ok: true; result: T } | { ok: false; status: 400 | 403 | 404 | 409 | 422 | 503; error: string; reason?: ${ReversalRefusal} };

type Resolved = { ok: true; model: string; fields: ${RestoreField}[] } | Extract<RestoreResult<never>, { ok: false }>;

// The edit's plan, from the record's own history: the event has to store this record's key and
// belong to the record that has it now.
async function resolve(query: ${AuditQuery}, input: ${RestoreInput}): Promise<Resolved> {
  const model = ${schemaModelName}(input.model);
  const identity = model ? ${auditRecordIdentity}(model) : null;
  if (!model || !identity) return { ok: false, status: 404, error: "No such model in this panel" };
  if (!identity.identifiable) return { ok: false, status: 422, error: "Edits of this model can't be reverted: " + identity.reason + "." };
  const key = ${canonicalRecordKey}(identity, input.id);
  if (!key) return { ok: false, status: 400, error: "Invalid record id" };
  const item = await ${readRecordEvent}(query, { table: identity.table, key }, input.event);
  if (!item) return { ok: false, status: 404, error: "This event isn't part of this record's history." };
  const plan = ${restorePlan}(model, item);
  if (!plan.ok) return { ok: false, status: 422, error: plan.reason };
  return { ok: true, model, fields: plan.fields };
}

async function readRecord(model: string, id: string): Promise<Record<string, unknown> | null> {
  const found = ${reversalModel}(model);
  const key = found.ok ? ${reversalKey}(found.model, id) : null;
  if (!found.ok || key === null) return null;
  const keyColumn = found.model.keyColumn;
  return ((await ${read}) as Record<string, unknown> | undefined) ?? null;
}

const jsonValue = (value: unknown): unknown =>
  value === undefined ? null : JSON.parse(JSON.stringify(value, (_key, inner) => (typeof inner === "bigint" ? inner.toString() : inner)));
${clientValue(orm)}

/** The review of an eligible edit: what each field holds now and what the revert restores. */
export async function previewRestore(query: ${AuditQuery}, input: ${RestoreInput}): Promise<RestoreResult<RestorePreview>> {
  const resolved = await resolve(query, input);
  if (!resolved.ok) return resolved;
  const current = await readRecord(resolved.model, input.id);
  if (!current) return { ok: false, status: 404, error: "This record no longer exists." };
  return {
    ok: true,
    result: {
      eventId: input.event,
      version: ${recordVersion}(current),
      fields: resolved.fields.map((field) => ({ field: field.field, column: field.column, type: field.type, current: jsonValue(current[field.field]), restored: field.captured })),
    },
  };
}

/**
 * Reverts an eligible edit, all or nothing, as \`actor\`: every captured value before the edit is
 * restored in one Restore linked to the edit's event, unless the record changed since \`version\`
 * was reviewed (409, reason "changed": review it again).
 */
export async function restoreEdit(query: ${AuditQuery}, input: ${RestoreConfirmInput}, actor: string | null): Promise<RestoreResult<${ReversalOutcome}>> {
  try {
    const resolved = await resolve(query, input);
    if (!resolved.ok) return resolved;
    const values = Object.fromEntries(resolved.fields.map((field) => [field.field, clientValue(field.type, field.captured)]));
    const request = {
      model: resolved.model,
      id: input.id,
      action: "Restore" as const,
      write: { operation: "UPDATE" as const, values },
      expectedVersion: input.version,
      originalEventId: input.event,
      actor,
    };
    return { ok: true, result: ${reversalResponse}(await ${reverse}) };
  } catch (err) {
    if (err instanceof ${ReversalError}) return { ok: false, status: err.status, error: err.message, reason: err.reason };
    throw err;
  }
}
`;
};

export default writeAuditRestore;
