import { code } from "ts-poet";

/**
 * components/routes/audit/audit-format.ts: how the Audit Logs viewer words events and shows
 * captured values. Pure (no React), so the same rules hold in the list and the detail.
 */
export const writeAuditFormat = () => code`
const VERBS: Record<string, string> = { INSERT: "created", UPDATE: "updated", DELETE: "deleted" };

/** "status", "status and role", "status, role and name". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

/**
 * An event's fixed summary, e.g. "500 records updated in status and role". The table, field and
 * operation names are the ones recorded with the event, even if the schema changed since.
 */
export function auditSummary(event: { operation: string; affectedCount: number; fields: string[] | null }): string {
  const count = event.affectedCount === 1 ? "1 record" : event.affectedCount.toLocaleString("en-US") + " records";
  const verb = VERBS[event.operation] ?? "changed (" + event.operation + ")";
  if (event.fields === null) return count + " " + verb + " (the changed fields can't be read)";
  if (event.operation === "UPDATE" && event.fields.length === 0) return count + " " + verb + ", in no monitored field";
  if (event.operation === "UPDATE") return count + " " + verb + " in " + joinNames(event.fields);
  return count + " " + verb;
}

/** What a record shows for one field: a captured value, a captured null, or nothing captured. */
export type CapturedCell = { kind: "value"; text: string } | { kind: "null" } | { kind: "uncaptured" };

export function capturedCell(values: Record<string, unknown> | undefined, field: string): CapturedCell {
  if (!values || !Object.prototype.hasOwnProperty.call(values, field)) return { kind: "uncaptured" };
  const value = values[field];
  if (value === null) return { kind: "null" };
  return { kind: "value", text: typeof value === "string" ? value : JSON.stringify(value) };
}

/** The fields a record shows: the event's changed fields, then any other captured ones. */
export function recordFields(fields: string[], record: { before?: Record<string, unknown>; after?: Record<string, unknown> }): string[] {
  const shown = [...fields];
  for (const name of [...Object.keys(record.before ?? {}), ...Object.keys(record.after ?? {})]) {
    if (!shown.includes(name)) shown.push(name);
  }
  return shown;
}

/** "id 42", or "orderId 42 · line 2" for a composite key. */
export function recordKeyLabel(key: Record<string, string>): string {
  return Object.entries(key)
    .map(([name, value]) => name + " " + value)
    .join(" · ");
}

/** Unknown attribution is shown as such, never left blank. */
export const UNKNOWN = "Unknown";
export const actorLabel = (actor: string | null): string => actor ?? UNKNOWN;
export const sourceLabel = (source: string | null): string => source ?? UNKNOWN;

/** A <input type="datetime-local"> value (local time) as the instant the queries take, or undefined. */
export function localInputToIso(value: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/**
 * The Audit Logs page's path (under the panel's base) opened on an event and/or filtered to a
 * table's record: what app/<panel>/audit/page.tsx reads back.
 */
export function auditLogsPath(start: { event?: number; table?: string; record?: string }): string {
  const params = new URLSearchParams();
  if (start.table) params.set("table", start.table);
  if (start.record) params.set("record", start.record);
  if (start.event !== undefined) params.set("event", String(start.event));
  const query = params.toString();
  return "/audit" + (query ? "?" + query : "");
}

/** "unitPrice" and "unit_price" read as "Unit price"; the recorded name is shown beside it. */
export function humanizeField(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

/** What Record History needs of an event to title it. */
export interface HistoryTitleInput {
  operation: string;
  action: string | null;
  captureMode: string;
  affectedCount: number;
  fields: string[];
  payloadError: string | null;
}

/**
 * A Record History item's title, from the record's own changes: "Price updated", "Price and
 * stock updated", "4 fields updated", "Record created". A Summary event only says the record
 * took part, since its field names are the batch's.
 */
export function historyTitle(event: HistoryTitleInput): string {
  const verb = VERBS[event.operation];
  if (event.captureMode === "Summary") {
    const batch = event.affectedCount === 1 ? "a change" : "a change of " + event.affectedCount.toLocaleString("en-US") + " records";
    return "Part of " + batch + (verb ? " (" + verb + ")" : "");
  }
  if (event.operation === "INSERT") {
    if (event.action === "Import") return "Record imported";
    if (event.action === "Duplicate") return "Record created as a copy";
    return "Record created";
  }
  if (event.operation === "DELETE") return "Record deleted";
  if (event.operation !== "UPDATE") return "Record changed (" + event.operation + ")";
  if (event.payloadError || event.fields.length === 0) return "Record updated";
  if (event.fields.length <= 2) {
    const [first, ...rest] = event.fields.map(humanizeField);
    return joinNames([first, ...rest.map((name) => name.toLowerCase())]) + " updated";
  }
  return event.fields.length + " fields updated";
}

/** How long a value may be before it is shortened, with a way to expand it. */
export const LONG_VALUE = 120;

/**
 * A captured value as the panel's table shows it, by the field's schema type when it is known
 * (instants in the viewer's zone, booleans as true/false, JSON as JSON); a field no longer in the
 * schema, or a value of another shape, is shown as recorded.
 */
export function formatHistoryValue(value: unknown, type?: string): string {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") {
    const base = (type ?? "").toLowerCase();
    // Only an instant with its zone is moved to the viewer's: a zoneless date-time was stored as
    // written, and reading it in any zone could shift it.
    if ((base === "datetime" || base.startsWith("timestamp")) && /^\\d{4}-\\d{2}-\\d{2}T.*(?:[zZ]|[+-]\\d{2}:?\\d{2})$/.test(value)) {
      const date = new Date(value);
      if (!Number.isNaN(date.getTime())) return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    }
    return value;
  }
  return JSON.stringify(value);
}

/** An event's time in the viewer's locale and zone, with seconds. */
export function formatOccurredAt(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}
`;

export default writeAuditFormat;
