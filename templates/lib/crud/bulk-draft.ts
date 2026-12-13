import { code, imp } from "ts-poet";

const BulkField = imp("t:BulkField@@/lib/crud/bulk-update");
const BulkAssignment = imp("t:BulkAssignment@@/lib/crud/bulk-update");
const BulkFieldIssue = imp("t:BulkFieldIssue@@/lib/crud/bulk-update");
const BulkOverrideAssignment = imp("t:BulkOverrideAssignment@@/lib/crud/bulk-update");
const BulkProposedChange = imp("t:BulkProposedChange@@/lib/crud/bulk-records");
const BulkReview = imp("t:BulkReview@@/lib/crud/bulk-records");
const BulkCommitResult = imp("t:BulkCommitResult@@/lib/crud/bulk-records");
const completeFilters = imp("completeFilters@@/lib/crud/resolve-filters");

// Written to lib/crud/bulk-draft.ts: the Bulk Update panel's draft (which fields it changes and
// how, as the admin typed them) turned into the request the server checks, and the review's values
// described for reading. Pure and browser-safe; the server never trusts what this produces.
const writeBulkDraft = () => code`
/** What a draft does with one field. */
export type BulkDraftAction = "set" | "clear" | "today";

/** One field of the draft, with its value as typed (a boolean as "true"/"false"). */
export interface BulkDraftField {
  field: string;
  action: BulkDraftAction;
  text: string;
}

/** The actions a field offers: a value always, NULL when it's nullable, Current date on a date-only field. */
export function bulkActionsFor(field: ${BulkField}): { action: BulkDraftAction; label: string }[] {
  return [
    { action: "set", label: "Set to" },
    ...(field.nullable ? [{ action: "clear" as const, label: "Clear (NULL)" }] : []),
    ...(field.kind === "date" ? [{ action: "today" as const, label: "Current date" }] : []),
  ];
}

/** The text a newly added field starts with. */
export function initialBulkText(field: ${BulkField}): string {
  if (field.kind === "boolean") return "true";
  if (field.kind === "enum") return field.enumValues?.[0] ?? "";
  if (field.color) return "#000000";
  return "";
}

const NUMBER = /^-?(\\d+\\.?\\d*|\\.\\d+)(e[-+]?\\d+)?$/i;

/**
 * A typed value as the server reads it (lib/crud/bulk-update.ts readBulkValue): whole numbers and
 * floats as JSON numbers, bigints and decimals as their digits (so none are lost), booleans as
 * true/false, a date-time from the browser's local time as an ISO instant. Text the server can't
 * read is sent as is, so its message explains why.
 */
export function bulkRawValue(field: ${BulkField}, text: string): unknown {
  const trimmed = text.trim();
  switch (field.kind) {
    case "int":
    case "float":
      return NUMBER.test(trimmed) ? Number(trimmed) : text;
    case "bigint":
    case "decimal":
      return trimmed;
    case "boolean":
      return text === "true" ? true : text === "false" ? false : text;
    case "datetime": {
      // <input type="datetime-local"> gives local time without a zone.
      const local = /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?$/.test(trimmed) ? new Date(trimmed) : null;
      return local && !Number.isNaN(local.getTime()) ? local.toISOString() : text;
    }
    default:
      // Text (an empty string included) is a value as typed.
      return text;
  }
}

/** The draft's assignments, in the order the fields were added. */
export function bulkAssignments(fields: ${BulkField}[], draft: BulkDraftField[]): ${BulkAssignment}[] {
  return draft.flatMap((entry): ${BulkAssignment}[] => {
    const field = fields.find((f) => f.name === entry.field);
    if (!field) return [];
    if (entry.action === "clear") return [{ field: field.name, action: "clear" }];
    if (entry.action === "today") return [{ field: field.name, action: "today" }];
    return [{ field: field.name, action: "set", value: bulkRawValue(field, entry.text) }];
  });
}

/** A record's own action on a field of the change, after a paused attempt: its own value, NULL, or keep it unchanged. */
export interface BulkDraftOverride {
  action: "set" | "clear" | "keep";
  text: string;
}

/** Per record id, per field. */
export type BulkDraftOverrides = Record<string, Record<string, BulkDraftOverride>>;

/**
 * The request's overrides: for each record still in the update, its own actions on fields the
 * draft still changes. Undefined when there are none.
 */
export function bulkOverrideAssignments(
  fields: ${BulkField}[],
  draft: BulkDraftField[],
  overrides: BulkDraftOverrides,
  excluded: ReadonlySet<string>,
): Record<string, ${BulkOverrideAssignment}[]> | undefined {
  const inDraft = new Set(draft.map((d) => d.field));
  const result: Record<string, ${BulkOverrideAssignment}[]> = {};
  for (const [id, own] of Object.entries(overrides)) {
    if (excluded.has(id)) continue;
    const assignments = Object.entries(own).flatMap(([name, override]): ${BulkOverrideAssignment}[] => {
      const field = fields.find((f) => f.name === name);
      if (!field || !inDraft.has(name)) return [];
      if (override.action === "keep") return [{ field: name, action: "keep" }];
      if (override.action === "clear") return [{ field: name, action: "clear" }];
      return [{ field: name, action: "set", value: bulkRawValue(field, override.text) }];
    });
    if (assignments.length > 0) result[id] = assignments;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** The overrides without a field the draft no longer changes. */
export function withoutFieldOverrides(overrides: BulkDraftOverrides, field: string): BulkDraftOverrides {
  const result: BulkDraftOverrides = {};
  for (const [id, own] of Object.entries(overrides)) {
    const rest = Object.fromEntries(Object.entries(own).filter(([name]) => name !== field));
    if (Object.keys(rest).length > 0) result[id] = rest;
  }
  return result;
}

/** The ids still in the update: the given ones without the excluded. */
export function remainingIds(ids: string[], excluded: ReadonlySet<string>): string[] {
  return ids.filter((id) => !excluded.has(id));
}

/** The filter a filtered update sends: the draft's complete conditions (half-written ones are left out). */
export function bulkTargetFilter(draft: Crud.FilterGroup): Crud.FilterGroup {
  return ${completeFilters}(draft) ?? { type: "group", combinator: draft.combinator, children: [] };
}

/** The browser's IANA time zone, which Current date is resolved in. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Field problems by field, and the ones that concern the whole change. */
export function groupBulkIssues(issues: ${BulkFieldIssue}[]): { byField: Record<string, string[]>; general: string[] } {
  const byField: Record<string, string[]> = {};
  const general: string[] = [];
  for (const issue of issues) {
    if (issue.field) (byField[issue.field] ??= []).push(issue.message);
    else general.push(issue.message);
  }
  return { byField, general };
}

/** A value as the review shows it: NULL and the empty string stay distinguishable. */
export function describeBulkValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (value === "") return "“” (empty)";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/** A proposed change as the review states it. */
export function describeProposedChange(change: ${BulkProposedChange}): string {
  if (change.action === "clear") return "cleared to NULL";
  if (change.action === "today") return "Current date (" + describeBulkValue(change.value) + ")";
  return "set to " + describeBulkValue(change.value);
}

const OPERATOR_TEXT: Record<Crud.FilterOperator, string> = {
  equals: "=",
  not: "≠",
  contains: "contains",
  startsWith: "starts with",
  endsWith: "ends with",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
};

/** A filter tree in one line, for the review: a = "1" AND (b > "2" OR some orders where (total ≥ "10")). */
export function describeFilter(group: Crud.FilterGroup): string {
  const node = (child: Crud.FilterNode): string => {
    if (child.type === "group") return "(" + describeFilter(child) + ")";
    if (child.type === "relation") {
      const where = child.where && child.where.children.length > 0 ? " where (" + describeFilter(child.where) + ")" : "";
      return child.mode + " " + child.relation + where;
    }
    return child.field + " " + OPERATOR_TEXT[child.operator] + " " + JSON.stringify(child.value);
  };
  const text = group.children.map(node).join(" " + group.combinator.toUpperCase() + " ");
  return group.not ? "NOT (" + text + ")" : text;
}

/**
 * Whether a failed request was answered with a refusal (a 4xx status, from the REST route or the
 * tRPC procedure): the server decided, and nothing was written. Anything else (no response, a lost
 * connection, a server error) leaves the outcome unverified.
 */
export function isDefiniteRefusal(err: unknown): boolean {
  const e = (err ?? {}) as { status?: unknown; data?: { httpStatus?: unknown } | null };
  const status = typeof e.status === "number" ? e.status : typeof e.data?.httpStatus === "number" ? e.data.httpStatus : null;
  return status !== null && status >= 400 && status < 500;
}

/** One targeted record's outcome, for the expandable list after an update. */
export interface BulkOutcomeRow {
  id: string;
  label?: string;
  outcome: "updated" | "matching" | "excluded";
  detail: string;
  /** An updated record's fields the database stored differently from what was submitted. */
  stored?: string[];
}

/**
 * Every record the update addressed, with its outcome: updated (with the fields written),
 * already matching, or excluded (by the review, or by the admin after a pause).
 */
export function bulkOutcomeRows(
  review: ${BulkReview},
  result: Extract<${BulkCommitResult}, { status: "updated" }>,
  excludedByAdmin: ReadonlySet<string>,
): BulkOutcomeRow[] {
  const labelOf = new Map(review.rows.map((row) => [row.id, row.label]));
  const fieldLabel = new Map(review.changes.map((change) => [change.field, change.label]));
  const withLabel = (id: string) => (labelOf.get(id) ? { label: labelOf.get(id) } : {});
  const storedOf = new Map((result.stored ?? []).map((d) => [d.id, d.fields]));
  const storedText = (id: string) => {
    const fields = storedOf.get(id);
    if (!fields) return {};
    return {
      stored: fields.map(
        (f) => (fieldLabel.get(f.field) ?? f.field) + ": stored " + describeBulkValue(f.stored) + ", submitted " + describeBulkValue(f.submitted),
      ),
    };
  };
  const rows: BulkOutcomeRow[] = [
    ...result.updated.map((id) => ({
      id,
      ...withLabel(id),
      outcome: "updated" as const,
      detail: "Updated " + (result.written[id] ?? []).map((field) => fieldLabel.get(field) ?? field).join(", "),
      ...storedText(id),
    })),
    ...result.matching.map((id) => ({ id, ...withLabel(id), outcome: "matching" as const, detail: "Already held these values" })),
    ...review.excluded.map((e) => ({
      id: e.id,
      outcome: "excluded" as const,
      detail: e.reason === "missing" ? "Excluded: no longer exists" : "Excluded: no longer matches the filter",
    })),
  ];
  const listed = new Set(rows.map((row) => row.id));
  for (const id of excludedByAdmin) {
    if (!listed.has(id)) rows.push({ id, outcome: "excluded", detail: "Excluded by you" });
  }
  return rows;
}

/**
 * What the panel says when stored values differ from the submitted ones. The table's triggers are
 * named only when the server's verified trigger catalog lists them; otherwise no cause is given.
 */
export function storedDifferenceNote(result: Extract<${BulkCommitResult}, { status: "updated" }>): string | null {
  const count = result.stored?.length ?? 0;
  if (count === 0) return null;
  const records = count === 1 ? "1 updated record holds" : count + " updated records hold";
  const cause = result.triggers?.length
    ? " This table has triggers that run as records are updated (" + result.triggers.join(", ") + "), which can change the values written."
    : "";
  return records + " values that differ from the ones submitted; the stored values are shown below." + cause;
}

/** The selection after an update of it: processed records are cleared, excluded ones stay selected. */
export function remainingSelection(selected: Iterable<string>, result: Extract<${BulkCommitResult}, { status: "updated" }>): Set<string> {
  const processed = new Set([...result.updated, ...result.matching]);
  return new Set([...selected].filter((id) => !processed.has(id)));
}
`;

export default writeBulkDraft;
