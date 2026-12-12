import { code, imp } from "ts-poet";

import { auditTableFromModel, isCapturable } from "../../../src/audit/triggers";

/** How a model's records are found in audit events, or why they can't be. */
export type AuditRecordIdentity =
  | { identifiable: true; table: string; primaryKey: string[]; integerKey: boolean }
  | { identifiable: false; table: string; reason: string };

// Integer key types, from Prisma (Int, BigInt) and SQL schemas. Their stored key is the number's
// text, so an id written as "042" in a URL still finds the record's events.
const INTEGER_TYPE = /^(int|integer|bigint|smallint|tinyint|mediumint|int2|int4|int8|serial|bigserial|smallserial)\b/i;

/**
 * Each model's audit identity, worked out the way the capture triggers identify its records
 * (auditTableFromModel in src/audit/triggers.ts): the table as the database names it and the
 * primary-key columns. A record page addresses one record by one id, so a model with a composite
 * key, no key, or a key the triggers never store (a credential or binary column) has no record
 * history; its events stay in the global log.
 */
export function auditRecordIdentities(schema: PrismaSchema.ParsedSchema): Record<string, AuditRecordIdentity> {
  const names = schema.models.map((model) => model.name);
  const identities: Record<string, AuditRecordIdentity> = {};
  for (const model of schema.models) {
    const table = model.mapName ?? model.name;
    let audited;
    try {
      audited = auditTableFromModel(model, names);
    } catch {
      identities[model.name] = { identifiable: false, table, reason: "it has no primary key" };
      continue;
    }
    const keyColumns = audited.primaryKey.map((name) => audited.columns.find((column) => column.name === name));
    if (audited.primaryKey.length !== 1) {
      identities[model.name] = { identifiable: false, table, reason: "its primary key spans several columns" };
    } else if (keyColumns.some((column) => !column || !isCapturable(column))) {
      identities[model.name] = { identifiable: false, table, reason: "its primary key is a column audit events never store" };
    } else {
      const keyField = model.fields.find((field) => field.isId) ?? model.fields.find((field) => field.name === audited.primaryKey[0]);
      identities[model.name] = { identifiable: true, table, primaryKey: audited.primaryKey, integerKey: INTEGER_TYPE.test(keyField?.type ?? "") };
    }
  }
  return identities;
}

const AuditRecordKey = imp("t:AuditRecordKey@@/lib/audit/contract");
const AuditQuery = imp("t:AuditQuery@@/lib/audit/queries");
const RecordHistoryInput = imp("t:RecordHistoryInput@@/lib/audit/queries");
const RecordHistoryResult = imp("t:RecordHistoryResult@@/lib/audit/queries");
const readAuditSetup = imp("readAuditSetup@@/lib/audit/queries");
const readRecordHistory = imp("readRecordHistory@@/lib/audit/queries");
const restorePlan = imp("restorePlan@@/lib/audit/restore-plan");
const schemaModelName = imp("schemaModelName@@/lib/audit/restore-plan");

/**
 * lib/audit/record-history.ts: Record History's server side. Each model's audit identity, written
 * from the schema with the panel (like the CRUD routes, so `acaraje update schema` keeps it in
 * step), and the lookup both API layers answer with: the record page's model and id resolved to
 * the table and canonical key its events store, then lib/audit/queries.ts's readRecordHistory.
 */
export const writeAuditRecordHistory = (schema: PrismaSchema.ParsedSchema) => code`
export type AuditRecordIdentity =
  | { identifiable: true; table: string; primaryKey: string[]; integerKey: boolean }
  | { identifiable: false; table: string; reason: string };

/** Every model of the panel, by model name. A model missing here isn't one of the panel's. */
export const AUDIT_RECORD_IDENTITIES: Record<string, AuditRecordIdentity> = ${JSON.stringify(auditRecordIdentities(schema), null, 2)};

/** A model's identity by the name a record page's URL gives (any letter case), or null. */
export function auditRecordIdentity(model: string): AuditRecordIdentity | null {
  if (Object.prototype.hasOwnProperty.call(AUDIT_RECORD_IDENTITIES, model)) return AUDIT_RECORD_IDENTITIES[model];
  const name = Object.keys(AUDIT_RECORD_IDENTITIES).find((candidate) => candidate.toLowerCase() === model.toLowerCase());
  return name ? AUDIT_RECORD_IDENTITIES[name] : null;
}

const WHOLE_NUMBER = /^-?\\d+$/;

/**
 * A record page's id as the canonical key its events store (each key column as text), or null
 * when the id can't name a record of the model.
 */
export function canonicalRecordKey(identity: Extract<AuditRecordIdentity, { identifiable: true }>, id: string): ${AuditRecordKey} | null {
  const text = id.trim();
  if (text === "") return null;
  if (identity.integerKey) {
    if (!WHOLE_NUMBER.test(text)) return null;
    return { [identity.primaryKey[0]]: BigInt(text).toString() };
  }
  return { [identity.primaryKey[0]]: id };
}

/** A history, or why the request names no record of the panel (404) or no valid id (400). */
export type RecordHistoryLookup =
  | { ok: true; result: ${RecordHistoryResult} }
  | { ok: false; status: 400 | 404; error: string };

/**
 * One record's history, for the record page's \`model\` and \`id\`. Only the panel's models are
 * answered, behind the panel session the callers check; values are projected to the record and
 * credential fields withheld by readRecordHistory.
 */
export async function lookUpRecordHistory(query: ${AuditQuery}, input: ${RecordHistoryInput}): Promise<RecordHistoryLookup> {
  const identity = auditRecordIdentity(input.model);
  if (!identity) return { ok: false, status: 404, error: "No such model in this panel" };
  if (!identity.identifiable) {
    const setup = await ${readAuditSetup}(query);
    const unidentifiable = "This model's records can't be found in audit events: " + identity.reason + ".";
    return { ok: true, result: { setup, identity: null, unidentifiable, events: [], nextCursor: null, previousRecord: null } };
  }
  const key = canonicalRecordKey(identity, input.id);
  if (!key) return { ok: false, status: 400, error: "Invalid record id" };
  const history = await ${readRecordHistory}(query, { table: identity.table, key }, { cursor: input.cursor, limit: input.limit });
  // Each edit Record History can revert (lib/audit/restore-plan.ts) offers Revert in the timeline.
  const model = ${schemaModelName}(input.model);
  const events = history.events.map((event) => ({ ...event, revertible: model !== null && ${restorePlan}(model, event).ok }));
  return { ok: true, result: { ...history, events, unidentifiable: null } };
}
`;

export default writeAuditRecordHistory;
