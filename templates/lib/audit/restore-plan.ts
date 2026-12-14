import { code, imp } from "ts-poet";

const z = imp("z@zod");
const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const reversalModel = imp("reversalModel@@/lib/crud/reversals");
const RecordedHistoryItem = imp("t:RecordedHistoryItem@@/lib/audit/queries");

/**
 * lib/audit/restore-plan.ts: which edits Record History can revert, and the values a revert
 * restores, from a history item already projected to the record and the schema
 * (lib/parsed-schema.ts). Free of the database client, so lib/audit/record-history.ts marks each
 * timeline item with it and lib/audit/restore.ts executes it.
 */
export const writeAuditRestorePlan = () => code`
/** Which edit of which record to review or revert: the record page's model and id, and the event. */
export const restoreInput = ${z}.object({
  model: ${z}.string().trim().min(1).max(255),
  id: ${z}.string().min(1).max(1000),
  event: ${z}.coerce.number().int().positive(),
});
export type RestoreInput = ${z}.infer<typeof restoreInput>;

/** A confirmed revert: \`version\` is the record's version the admin reviewed in the preview. */
export const restoreConfirmInput = restoreInput.extend({ version: ${z}.string().min(1).max(100) });
export type RestoreConfirmInput = ${z}.infer<typeof restoreConfirmInput>;

/** One field a revert restores: its schema field and column, and the value captured before the edit. */
export interface RestoreField {
  field: string;
  column: string;
  type: string;
  /** As the event stores it (JSON): what the timeline shows as Before. */
  captured: unknown;
}

export type RestorePlan = { ok: true; fields: RestoreField[] } | { ok: false; reason: string };

// A Prisma field's column: its @map name, or the field's own.
export function auditColumnOf(field: PrismaSchema.PrismaField): string {
  for (const attribute of field.attributes) {
    const mapped = attribute.match(/^@map\\("([^"]+)"\\)$/);
    if (mapped) return mapped[1];
  }
  return field.name;
}

/** Defaults on insert do not make a column safe to leave out of a reversal. */
function recalculatedOnUpdate(field: PrismaSchema.PrismaField): boolean {
  const definition = field.rawLine ?? "";
  return field.attributes.includes("@updatedAt") ||
    /\\bAS\\s*\\(/i.test(definition) ||
    /\\bON\\s+UPDATE\\s+(?:CURRENT_TIMESTAMP|NOW|LOCALTIME|LOCALTIMESTAMP)\\b/i.test(definition);
}

/**
 * Whether an edit can be reverted, and what it restores. Revertible: a Detailed UPDATE of the
 * record that kept its key, where every changed value of the record was captured with its value
 * before, on fields the schema still has. Its fields are each column's value before the event (the
 * first change's, when one transaction changed the record more than once), except values the
 * database or Prisma sets on every write (@updatedAt and the like), which a revert leaves to them.
 * A credential or binary field is never restored: the panel never keeps their values.
 */
export function restorePlan(
  model: string,
  item: Pick<${RecordedHistoryItem}, "operation" | "changes" | "payloadError" | "batchFields" | "keyChangedFrom" | "uncapturedFields">,
): RestorePlan {
  if (item.payloadError) return { ok: false, reason: "The captured details of this event can't be read." };
  if (item.operation !== "UPDATE") return { ok: false, reason: "Only edits can be reverted." };
  if (item.batchFields !== null) return { ok: false, reason: "This event keeps the record's key but not its values." };
  if (item.keyChangedFrom !== null) return { ok: false, reason: "This edit changed the record's key." };
  if (item.changes.length === 0) return { ok: false, reason: "No values were captured for this edit." };

  const before = new Map<string, unknown>();
  for (const change of item.changes) {
    for (const column of Object.keys(change.after ?? {})) {
      if (!change.before || !Object.prototype.hasOwnProperty.call(change.before, column)) {
        return { ok: false, reason: "Not every value this edit changed was captured, so it can't be reverted as a whole." };
      }
      if (!before.has(column)) before.set(column, change.before[column]);
    }
  }
  if (before.size === 0) return { ok: false, reason: "No values were captured for this edit (only fields that aren't monitored changed)." };

  const found = ${reversalModel}(model);
  if (!found.ok) return { ok: false, reason: found.error.message };
  const schemaModel = ${parsedSchema}.models.find((candidate) => candidate.name === found.model.name)!;
  // The record's own columns: a Prisma relation field is not one (its foreign key column is).
  const fields = schemaModel.fields.filter((field) => !field.isList && (!field.isRelation || (field.relationFields ?? []).includes(field.name)));
  const byColumn = new Map(fields.map((field) => [auditColumnOf(field), field]));
  if (item.uncapturedFields === null) {
    return { ok: false, reason: "This event doesn't say whether all changed values were captured, so it can't be reverted as a whole." };
  }
  for (const column of item.uncapturedFields) {
    const field = byColumn.get(column);
    if (!field || !recalculatedOnUpdate(field) || found.model.sensitive.has(field.name)) {
      return { ok: false, reason: "Not every value this edit changed was captured, so it can't be reverted as a whole." };
    }
  }

  const restored: RestoreField[] = [];
  for (const [column, captured] of before) {
    const field = byColumn.get(column);
    if (!field) return { ok: false, reason: column + " is no longer a field of " + schemaModel.name + "." };
    if (found.model.sensitive.has(field.name)) return { ok: false, reason: "This edit changed " + field.name + ", whose values the panel never keeps." };
    if (recalculatedOnUpdate(field)) continue;
    restored.push({ field: field.name, column, type: field.type, captured });
  }
  if (restored.length === 0) return { ok: false, reason: "This edit only changed values the database sets itself." };
  return { ok: true, fields: restored };
}

/** The model a record page's URL names (any letter case), as the schema names it, or null. */
export function schemaModelName(model: string): string | null {
  const names = ${parsedSchema}.models.map((candidate) => candidate.name);
  return names.find((name) => name === model) ?? names.find((name) => name.toLowerCase() === model.toLowerCase()) ?? null;
}
`;

export default writeAuditRestorePlan;
