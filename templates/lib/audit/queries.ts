import { code, imp } from "ts-poet";

const z = imp("z@zod");
const AUDIT_OPERATIONS = imp("AUDIT_OPERATIONS@@/lib/audit/contract");
const AUDIT_ACTIONS = imp("AUDIT_ACTIONS@@/lib/audit/contract");
const AUDIT_OCCURRED_AT_SQL = imp("AUDIT_OCCURRED_AT_SQL@@/lib/audit/contract");
const checkAuditLogColumns = imp("checkAuditLogColumns@@/lib/audit/contract");
const readAuditEvent = imp("readAuditEvent@@/lib/audit/contract");
const readAuditMetadata = imp("readAuditMetadata@@/lib/audit/contract");
const AuditEventMetadata = imp("t:AuditEventMetadata@@/lib/audit/contract");
const AuditRecordChange = imp("t:AuditRecordChange@@/lib/audit/contract");
const AuditRecordKey = imp("t:AuditRecordKey@@/lib/audit/contract");
const uncapturedAuditFields = imp("uncapturedAuditFields@@/lib/audit/contract");
const isCredentialField = imp("isCredentialField@@/lib/crud/duplication");
const isAuditTrigger = imp("isAuditTrigger@@/lib/triggers/read");
const parsedTriggers = imp("parsedTriggers@@/lib/parsed-triggers");

type Dialect = "postgresql" | "mysql" | "sqlite";

const q = (dialect: Dialect, name: string) => (dialect === "mysql" ? "`" + name + "`" : `"${name}"`);

// Replaced at runtime by AUDIT_OCCURRED_AT_SQL, which lib/audit/contract.ts owns.
const OCCURRED_AT = "%OCCURRED_AT%";

// The SQL fragments the queries are assembled from, for one database. `?` marks a parameter; the
// runtime numbers them ($1, $2, ...) on PostgreSQL.
function fragments(dialect: Dialect) {
  const c = (name: string) => q(dialect, name);
  const t = c("AuditLogs");
  const occurredAt = `${c("occurredAt")}`;
  // Metadata only: the list never reads payload values, only the changed field names.
  //
  // One malformed event must not break the list, and these fragments run on every event before
  // the tolerant payload reader (lib/audit/contract.ts) sees any: each one reads only a payload of
  // the shape it expects, and treats any other as having no fields or no records. PostgreSQL's
  // jsonb and MySQL's JSON column only hold valid JSON; SQLite's payload is text (with no
  // json_valid check in Prisma's model), so it is checked first, by a CASE, which SQLite evaluates
  // in order. MySQL's path wildcards already skip a value of the wrong shape.
  const p = c("payload");
  const fields = {
    postgresql: `${p}->'fields'`,
    mysql: `JSON_EXTRACT(${p}, '$.fields')`,
    sqlite: `CASE WHEN json_valid(${p}) THEN json_extract(${p}, '$.fields') END`,
  }[dialect];
  const metadata = [
    c("id"),
    // Read in a time-zone-independent form: lib/audit/contract.ts's AUDIT_OCCURRED_AT_SQL.
    `${OCCURRED_AT} AS ${c("occurredAt")}`,
    ...["tableName", "operation", "action", "actor", "source", "captureMode", "affectedCount", "originalEventId"].map(c),
  ].join(", ");
  // A time bound, given as ISO 8601 (PostgreSQL, SQLite) or epoch seconds (MySQL, whose TIMESTAMP
  // comparisons happen in the session's time zone, as FROM_UNIXTIME's result does).
  const since = { postgresql: `${occurredAt} >= ?::timestamptz`, mysql: `${occurredAt} >= FROM_UNIXTIME(?)`, sqlite: `julianday(${occurredAt}) >= julianday(?)` }[dialect];
  const until = { postgresql: `${occurredAt} <= ?::timestamptz`, mysql: `${occurredAt} <= FROM_UNIXTIME(?)`, sqlite: `julianday(${occurredAt}) <= julianday(?)` }[dialect];
  // Whether any record of the event has a key part equal to the parameter (keys are stored as
  // text). Detailed events and Summary events with keys have records; others never match.
  const record = {
    postgresql: `EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${p}->'records') = 'array' THEN ${p}->'records' ELSE '[]'::jsonb END) AS r(value), jsonb_each_text(CASE WHEN jsonb_typeof(r.value->'key') = 'object' THEN r.value->'key' ELSE '{}'::jsonb END) AS k WHERE k.value = ?)`,
    mysql: `COALESCE(JSON_CONTAINS(JSON_EXTRACT(${p}, '$.records[*].key.*'), JSON_QUOTE(?)), 0) = 1`,
    sqlite: `CASE WHEN json_valid(${p}) THEN CASE WHEN json_type(${p}, '$.records') = 'array' THEN EXISTS (SELECT 1 FROM json_each(${p}, '$.records') AS r, json_each(CASE WHEN r.type = 'object' THEN CASE WHEN json_type(r.value, '$.key') = 'object' THEN r.value END END, '$.key') AS k WHERE k.value = ?) ELSE 0 END ELSE 0 END`,
  }[dialect];
  // Whether one of the event's records has exactly this key: the parameter is the key's JSON, its
  // columns in primary-key order (SQLite compares the JSON text, PostgreSQL and MySQL the values).
  const recordKey = {
    postgresql: `EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${p}->'records') = 'array' THEN ${p}->'records' ELSE '[]'::jsonb END) AS r(value) WHERE r.value->'key' = ?::jsonb)`,
    mysql: `COALESCE(JSON_OVERLAPS(JSON_EXTRACT(${p}, '$.records[*].key'), JSON_ARRAY(CAST(? AS JSON))), 0) = 1`,
    sqlite: `CASE WHEN json_valid(${p}) THEN CASE WHEN json_type(${p}, '$.records') = 'array' THEN EXISTS (SELECT 1 FROM json_each(${p}, '$.records') AS r WHERE r.type = 'object' AND json_type(r.value, '$.key') = 'object' AND json_extract(r.value, '$.key') = json(?)) ELSE 0 END ELSE 0 END`,
  }[dialect];
  // Whether one of the event's records with exactly this key moved into it: an update stores the
  // record under its new key, with the key column's old value in before. Parameters: the key's
  // JSON, the key column (on MySQL and SQLite as the JSON path keyColumnPath gives, read from the
  // whole stored record), and the key's text, which the old value must differ from.
  const recordKeyMovedIn = {
    postgresql: `EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${p}->'records') = 'array' THEN ${p}->'records' ELSE '[]'::jsonb END) AS r(value) WHERE r.value->'key' = ?::jsonb AND jsonb_typeof(r.value->'before') = 'object' AND (r.value->'before'->>(?::text)) <> ?)`,
    mysql: `EXISTS (SELECT 1 FROM JSON_TABLE(${p}, '$.records[*]' COLUMNS (k JSON PATH '$.key', v JSON PATH '$')) AS r WHERE r.k = CAST(? AS JSON) AND JSON_TYPE(JSON_EXTRACT(r.v, ?)) NOT IN ('NULL', 'OBJECT', 'ARRAY') AND JSON_UNQUOTE(JSON_EXTRACT(r.v, ?)) <> ?)`,
    sqlite: `CASE WHEN json_valid(${p}) THEN CASE WHEN json_type(${p}, '$.records') = 'array' THEN EXISTS (SELECT 1 FROM json_each(${p}, '$.records') AS r WHERE r.type = 'object' AND json_type(r.value, '$.key') = 'object' AND json_extract(r.value, '$.key') = json(?) AND json_type(r.value, ?) NOT IN ('null', 'object', 'array') AND CAST(json_extract(r.value, ?) AS TEXT) <> ?) ELSE 0 END ELSE 0 END`,
  }[dialect];
  const at = `(SELECT ${occurredAt} FROM ${t} WHERE ${c("id")} = ?)`;
  return {
    columns: {
      postgresql: `SELECT column_name AS "name" FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'AuditLogs'`,
      mysql: "SELECT COLUMN_NAME AS `name` FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'AuditLogs'",
      sqlite: `SELECT name AS "name" FROM pragma_table_info('AuditLogs')`,
    }[dialect],
    list: `SELECT ${metadata}, ${fields} AS ${c("fields")} FROM ${t}`,
    // Record History reads whole payloads, a short page at a time, to project one record's changes.
    history: `SELECT ${metadata}, ${c("payload")} FROM ${t}`,
    detail: `SELECT ${metadata}, ${c("payload")} FROM ${t} WHERE ${c("id")} = ? AND ${c("operation")} <> 'CONTEXT'`,
    event: `${c("operation")} <> 'CONTEXT'`,
    id: `${c("id")} = ?`,
    table: `${c("tableName")} = ?`,
    operation: `${c("operation")} = ?`,
    action: `${c("action")} = ?`,
    actor: `${c("actor")} = ?`,
    since,
    until,
    record,
    recordKey,
    recordKeyMovedIn,
    // After the cursor event in newest-first order (occurredAt, then id, descending).
    after: `(${occurredAt} < ${at} OR (${occurredAt} = ${at} AND ${c("id")} < ?))`,
    // Before it in that order: newer than the event; fromEvent includes the event itself.
    newer: `(${occurredAt} > ${at} OR (${occurredAt} = ${at} AND ${c("id")} > ?))`,
    fromEvent: `(${occurredAt} > ${at} OR (${occurredAt} = ${at} AND ${c("id")} >= ?))`,
    order: ` ORDER BY ${occurredAt} DESC, ${c("id")} DESC LIMIT `,
  };
}

/**
 * lib/audit/queries.ts: Audit Logs' read-only queries (setup check, the newest-first list and an
 * event's detail), for the project's database. Both API layers and both clients use it, through a
 * function that runs one parameterized statement (lib/audit/database.ts).
 */
export const writeAuditQueries = (dialect: Dialect) => code`
/** Runs one statement with its parameters and returns its rows. */
export type AuditQuery = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

const SQL = withOccurredAt(${JSON.stringify(fragments(dialect), null, 2)});

function withOccurredAt<T extends Record<string, string>>(fragments: T): T {
  const occurredAt = ${AUDIT_OCCURRED_AT_SQL}[${JSON.stringify(dialect)}];
  return Object.fromEntries(Object.entries(fragments).map(([name, sql]) => [name, sql.replace(${JSON.stringify(OCCURRED_AT)}, occurredAt)])) as T;
}
${dialect === "postgresql" ? code`
// Numbers the ? parameters as PostgreSQL's $1, $2, ... (the fragments hold no other ?).
function numbered(sql: string): string {
  let n = 0;
  return sql.replace(/\\?/g, () => "$" + ++n);
}` : code`
const numbered = (sql: string): string => sql;`}

/**
 * Which tables are being captured: those with managed audit triggers (recognised by their
 * ownership marker, whatever their names) in the trigger catalog lib/parsed-triggers.ts recorded
 * at \`inspectedAt\`. Unavailable until the catalog has been read: unknown, not none.
 */
export type AuditCaptureStatus =
  | { status: "verified"; inspectedAt: string; tables: string[] }
  | { status: "unavailable"; reason: string };

/**
 * Whether the panel can read audit events: the AuditLogs table exists (unconfigured otherwise)
 * and has every contract column (incompatible otherwise, with the missing ones). A ready table
 * only stores events: \`capture\` says which tables' changes are being recorded.
 */
export type AuditSetup =
  | { state: "ready"; capture: AuditCaptureStatus; capturedTables: string[] }
  | { state: "unconfigured" }
  | { state: "incompatible"; missing: string[] };

export function auditCaptureStatus(state: Triggers.ParsedTriggers = ${parsedTriggers}): AuditCaptureStatus {
  if (state.status !== "verified") return { status: "unavailable", reason: state.reason };
  const tables = new Set(state.catalog.triggers.filter(${isAuditTrigger}).map((trigger) => trigger.table));
  return { status: "verified", inspectedAt: state.inspectedAt, tables: [...tables].sort() };
}

export async function readAuditSetup(query: AuditQuery, triggers: Triggers.ParsedTriggers = ${parsedTriggers}): Promise<AuditSetup> {
  const rows = await query(SQL.columns, []);
  if (rows.length === 0) return { state: "unconfigured" };
  const check = ${checkAuditLogColumns}(rows.map((row) => String(row.name)));
  if (!check.ok) return { state: "incompatible", missing: check.missing };
  const capture = auditCaptureStatus(triggers);
  return { state: "ready", capture, capturedTables: capture.status === "verified" ? capture.tables : [] };
}

const isoInstant = ${z}.iso.datetime({ offset: true });
const optionalText = (max: number) => ${z}.string().trim().min(1).max(max).optional();

/**
 * The list's filters and page. Every filter is optional and they combine with AND. \`record\` is a
 * record's primary key (a part of it, for composite keys), as text: it finds the events whose
 * stored records include it. \`cursor\` is the id of the last event of the previous page.
 */
export const auditListInput = ${z}.object({
  table: optionalText(255),
  operation: ${z}.enum(${AUDIT_OPERATIONS}).optional(),
  action: ${z}.enum(${AUDIT_ACTIONS}).optional(),
  actor: optionalText(1000),
  record: optionalText(1000),
  from: isoInstant.optional(),
  to: isoInstant.optional(),
  cursor: ${z}.coerce.number().int().positive().optional(),
  limit: ${z}.coerce.number().int().min(1).max(100).default(50),
});
export type AuditListInput = ${z}.infer<typeof auditListInput>;
/** The list's filters, as the viewer sends them (every one optional). */
export type AuditFilters = Omit<${z}.input<typeof auditListInput>, "cursor" | "limit">;

/** How many records an event's detail shows per page. */
export const AUDIT_RECORDS_PAGE = 25;

/** An event of the list: its metadata and the names of the fields it changed. */
export interface AuditListItem extends ${AuditEventMetadata} {
  /** Null when the payload's field list can't be read. */
  fields: string[] | null;
}

export interface AuditListResult {
  setup: AuditSetup;
  events: AuditListItem[];
  /** Pass as \`cursor\` for the next page; null on the last one. */
  nextCursor: number | null;
}

// A time bound as the database's parameter (see SQL.since).
const timeParam = (iso: string): unknown => ${dialect === "mysql" ? "Date.parse(iso) / 1000" : "new Date(iso).toISOString()"};

function readFields(value: unknown): string[] | null {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return Array.isArray(parsed) && parsed.every((field) => typeof field === "string") ? parsed : null;
}

/** The newest events matching \`input\`, one page at a time. */
export async function listAuditEvents(query: AuditQuery, input: AuditListInput): Promise<AuditListResult> {
  const setup = await readAuditSetup(query);
  if (setup.state !== "ready") return { setup, events: [], nextCursor: null };

  const where: string[] = [SQL.event];
  const params: unknown[] = [];
  const add = (condition: string, ...values: unknown[]) => {
    where.push(condition);
    params.push(...values);
  };
  if (input.table) add(SQL.table, input.table);
  if (input.operation) add(SQL.operation, input.operation);
  if (input.action) add(SQL.action, input.action);
  if (input.actor) add(SQL.actor, input.actor);
  if (input.from) add(SQL.since, timeParam(input.from));
  if (input.to) add(SQL.until, timeParam(input.to));
  if (input.record) add(SQL.record, input.record);
  if (input.cursor) add(SQL.after, input.cursor, input.cursor, input.cursor);

  // One more than a page tells whether there is a next one.
  const rows = await query(numbered(SQL.list + " WHERE " + where.join(" AND ") + SQL.order + (input.limit + 1)), params);
  const events = rows.slice(0, input.limit).map((row) => ({ ...${readAuditMetadata}(row), fields: readFields(row.fields) }));
  return { setup, events, nextCursor: rows.length > input.limit ? events[events.length - 1].id : null };
}

/** Which event to open, and which page of its records. */
export const auditEventInput = ${z}.object({
  id: ${z}.coerce.number().int().positive(),
  offset: ${z}.coerce.number().int().min(0).default(0),
  limit: ${z}.coerce.number().int().min(1).max(100).default(AUDIT_RECORDS_PAGE),
});
export type AuditEventInput = ${z}.infer<typeof auditEventInput>;

export interface AuditEventDetail extends ${AuditEventMetadata} {
  /** Null when the payload can't be read; \`payloadError\` says why. */
  fields: string[] | null;
  payloadError: string | null;
  /**
   * One page of the event's records, null when it stores none (Summary without keys). A value
   * present as null was captured as null; a field absent from before/after wasn't captured.
   */
  records: { total: number; offset: number; items: ${AuditRecordChange}[] } | null;
}

export type AuditEventResult = { setup: AuditSetup; event: AuditEventDetail | null };

// Credential values are never captured, in values or keys, but an event written by another
// source, or before a column was renamed into a credential, may hold one: it is withheld from
// every read, a record key's credential part included.
function withoutCredentials<T extends Record<string, unknown>>(values: T): T {
  return Object.fromEntries(Object.entries(values).filter(([name]) => !${isCredentialField}({ name }))) as T;
}

/** One event with a page of its records; \`event\` is null when there is no such event. */
export async function readAuditEventDetail(query: AuditQuery, input: AuditEventInput): Promise<AuditEventResult> {
  const setup = await readAuditSetup(query);
  if (setup.state !== "ready") return { setup, event: null };
  const [row] = await query(numbered(SQL.detail), [input.id]);
  if (!row) return { setup, event: null };

  const { payload, ...metadata } = ${readAuditEvent}(row);
  if (!payload.ok) return { setup, event: { ...metadata, fields: null, payloadError: payload.reason, records: null } };
  const all = payload.payload.records;
  const records = all
    ? {
        total: all.length,
        offset: input.offset,
        items: all.slice(input.offset, input.offset + input.limit).map((record) => ({
          key: withoutCredentials(record.key),
          ...(record.before ? { before: withoutCredentials(record.before) } : {}),
          ...(record.after ? { after: withoutCredentials(record.after) } : {}),
        })),
      }
    : null;
  return { setup, event: { ...metadata, fields: payload.payload.fields, payloadError: null, records } };
}

/** How many events a Record History page holds by default. */
export const RECORD_HISTORY_PAGE = 20;

/**
 * Which record's history to read, and which page. \`model\` and \`id\` are the record page's own
 * (the URL's); \`cursor\` is the id of the last event of the previous page.
 */
export const recordHistoryInput = ${z}.object({
  model: ${z}.string().trim().min(1).max(255),
  id: ${z}.string().min(1).max(1000),
  // Null on the first page: tRPC's infinite queries send their initial cursor as null.
  cursor: ${z}.coerce.number().int().positive().nullish(),
  limit: ${z}.coerce.number().int().min(1).max(50).default(RECORD_HISTORY_PAGE),
});
export type RecordHistoryInput = ${z}.infer<typeof recordHistoryInput>;

/** Who a record is in audit events: its table and canonical key. */
export interface RecordHistoryIdentity {
  table: string;
  key: ${AuditRecordKey};
}

/**
 * One event of a record's history, projected to that record on the server.
 *   Detailed: \`changes\` holds the record's own captured values (usually one change; more when one
 *     panel transaction changed the record more than once). \`fields\` names the fields they hold.
 *   Summary: the event stores only the record's key. \`changes\` is empty, and \`batchFields\` lists
 *     the fields the event changed across its whole batch, not necessarily in this record.
 * \`keyChangedFrom\` is the record's previous key when this event changed it: older events are
 * stored under that key and aren't part of this history.
 */
export interface RecordHistoryItem extends ${AuditEventMetadata} {
  fields: string[];
  changes: { before?: Record<string, unknown>; after?: Record<string, unknown> }[];
  batchFields: string[] | null;
  keyChangedFrom: string | null;
  /** Set when the payload can't be read: no values or fields are shown. */
  payloadError: string | null;
  /**
   * Whether Record History can revert this edit: decided by lookUpRecordHistory
   * (lib/audit/record-history.ts), which knows the schema. Always false as read here.
   */
  revertible: boolean;
}

/** Server-side history item before the reversal eligibility check. */
export interface RecordedHistoryItem extends RecordHistoryItem {
  uncapturedFields: string[] | null;
}

/**
 * Where a record's history begins, when events of an earlier record with the same key exist:
 *   deletion    the key's newest DELETE, after which the key was used again; the history starts
 *               after it.
 *   creation    the record's own creation (the key's newest INSERT); older events with the key
 *               belong to an earlier record, such as one whose key was changed away.
 *   key-change  the update that moved this record into the key; older events with the key belong
 *               to the record that had it before.
 * \`eventId\` is that event. A creation or key change is named only when older events exist.
 */
export interface RecordHistoryStart {
  eventId: number;
  occurredAt: string;
  boundary: "deletion" | "creation" | "key-change";
}

/**
 * A record's history. \`identity\` is null, with \`unidentifiable\` saying why, when the model's
 * records can't be found in audit events. \`previousRecord\` says where the record's own history
 * begins when older events with its key belong to an earlier record; those stay in the global log.
 */
export interface RecordHistoryResult {
  setup: AuditSetup;
  identity: RecordHistoryIdentity | null;
  unidentifiable: string | null;
  events: RecordHistoryItem[];
  /** Pass as \`cursor\` for the next page; null on the last one. */
  nextCursor: number | null;
  previousRecord: RecordHistoryStart | null;
}

const sameKey = (a: Record<string, unknown>, b: ${AuditRecordKey}): boolean => {
  const names = Object.keys(b);
  return Object.keys(a).length === names.length && names.every((name) => a[name] === b[name]);
};

// The record's own part of one event: its matching records' values, credentials withheld, and the
// field names they hold (in the event's order, then any others), never another record's.
function projectRecordEvent(row: Record<string, unknown>, key: ${AuditRecordKey}): RecordedHistoryItem {
  const { payload, ...metadata } = ${readAuditEvent}(row);
  const empty = { fields: [], changes: [], batchFields: null, keyChangedFrom: null, revertible: false, uncapturedFields: null };
  if (!payload.ok) return { ...metadata, ...empty, payloadError: payload.reason };
  const eventFields = payload.payload.fields.filter((name) => !${isCredentialField}({ name }));
  // A Summary event stored only the key: the record took part, and the field names are the batch's.
  if (metadata.captureMode === "Summary") return { ...metadata, ...empty, batchFields: eventFields, payloadError: null };
  const own = (payload.payload.records ?? []).filter((record) => sameKey(record.key, key));
  const changes = own.map((record) => ({
    ...(record.before ? { before: withoutCredentials(record.before) } : {}),
    ...(record.after ? { after: withoutCredentials(record.after) } : {}),
  }));
  const captured = new Set(changes.flatMap((change) => [...Object.keys(change.before ?? {}), ...Object.keys(change.after ?? {})]));
  const fields = [...eventFields.filter((name) => captured.has(name)), ...[...captured].filter((name) => !eventFields.includes(name))];
  // An update that changed the key itself is stored under the new key, its old value in before.
  const [column] = Object.keys(key);
  const previous = changes.map((change) => change.before?.[column]).find((value) => value !== undefined && value !== null && String(value) !== key[column]);
  return {
    ...metadata,
    fields,
    changes,
    uncapturedFields: ${uncapturedAuditFields}(own),
    batchFields: null,
    keyChangedFrom: previous === undefined ? null : String(previous),
    payloadError: null,
    revertible: false,
  };
}

/**
 * The JSON path of a key column inside a stored record's before values (MySQL, SQLite), its name
 * quoted as a path member.
 */
const keyColumnPath = (column: string): string => '$.before."' + column.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"') + '"';

/**
 * Where one record's own events begin (see RecordHistoryStart), as conditions on the events of its
 * table and key: \`base\` selects every event storing the key, \`start\` those from the record's own
 * beginning. \`previousRecord\` is set when older events with the key belong to an earlier record.
 */
async function recordBeginning(query: AuditQuery, identity: RecordHistoryIdentity) {
  const keyJson = JSON.stringify(identity.key);
  const [column] = Object.keys(identity.key);
  const base = [SQL.event, SQL.table, SQL.recordKey];
  const baseParams: unknown[] = [identity.table, keyJson];
  const newest = async (conditions: string[], params: unknown[]) => {
    const [row] = await query(numbered(SQL.list + " WHERE " + conditions.join(" AND ") + SQL.order + "1"), params);
    return row ? ${readAuditMetadata}(row) : null;
  };

  // Where this record's own events begin: the newest of the key's deletion (exclusive), its
  // creation and a move into it (both inclusive). A key changed away leaves no deletion behind, so
  // a creation or a move-in is what tells a new record apart from the one that had the key.
  const movedInParams = ${dialect === "postgresql" ? "[keyJson, column, identity.key[column]]" : "[keyJson, keyColumnPath(column), keyColumnPath(column), identity.key[column]]"};
  const candidates = [
    { boundary: "deletion" as const, event: await newest([...base, SQL.operation], [...baseParams, "DELETE"]) },
    { boundary: "creation" as const, event: await newest([...base, SQL.operation], [...baseParams, "INSERT"]) },
    { boundary: "key-change" as const, event: await newest([SQL.event, SQL.table, SQL.recordKeyMovedIn], [identity.table, ...movedInParams]) },
  ];
  // occurredAt is ISO 8601 UTC in one format, so text order is time order; the id breaks ties.
  const start = candidates
    .filter((candidate) => candidate.event !== null)
    .map((candidate) => ({ boundary: candidate.boundary, eventId: candidate.event!.id, occurredAt: candidate.event!.occurredAt }))
    .reduce<RecordHistoryStart | null>(
      (latest, candidate) =>
        !latest || candidate.occurredAt > latest.occurredAt || (candidate.occurredAt === latest.occurredAt && candidate.eventId > latest.eventId) ? candidate : latest,
      null,
    );

  const where: string[] = [];
  const params: unknown[] = [];
  let previousRecord: RecordHistoryStart | null = null;
  if (start) {
    where.push(start.boundary === "deletion" ? SQL.newer : SQL.fromEvent);
    params.push(start.eventId, start.eventId, start.eventId);
    // A deletion always ends an earlier record; a creation or a move-in does only when older
    // events with the key exist.
    const older = start.boundary === "deletion" ? null : await newest([...base, SQL.after], [...baseParams, start.eventId, start.eventId, start.eventId]);
    if (start.boundary === "deletion" || older) previousRecord = start;
  }
  return { base, baseParams, start: { where, params }, previousRecord };
}

/**
 * One event of a record's own history, projected to the record like readRecordHistory's, or null
 * when the event doesn't store the record's key or belongs to an earlier record that had it.
 */
export async function readRecordEvent(query: AuditQuery, identity: RecordHistoryIdentity, eventId: number): Promise<RecordedHistoryItem | null> {
  const setup = await readAuditSetup(query);
  if (setup.state !== "ready") return null;
  const { base, baseParams, start } = await recordBeginning(query, identity);
  const where = [...base, ...start.where, SQL.id];
  const [row] = await query(numbered(SQL.history + " WHERE " + where.join(" AND ") + SQL.order + "1"), [...baseParams, ...start.params, eventId]);
  return row ? projectRecordEvent(row, identity.key) : null;
}

/**
 * The newest events of one record, a page at a time: the events of \`identity.table\` that store
 * exactly \`identity.key\` (Detailed events and Summary events with keys), newest first with the
 * event id breaking ties, from the record's own beginning (see RecordHistoryStart). A key no event
 * created, moved into or deleted shows every event with it. Each event is projected to the record
 * before it leaves the server.
 */
export async function readRecordHistory(
  query: AuditQuery,
  identity: RecordHistoryIdentity,
  page: { cursor?: number | null; limit: number },
): Promise<Omit<RecordHistoryResult, "unidentifiable" | "events"> & { events: RecordedHistoryItem[] }> {
  const setup = await readAuditSetup(query);
  const none = { setup, identity, events: [], nextCursor: null, previousRecord: null };
  if (setup.state !== "ready") return none;

  const { base, baseParams, start, previousRecord } = await recordBeginning(query, identity);
  const where = [...base, ...start.where];
  const params = [...baseParams, ...start.params];
  if (page.cursor) {
    where.push(SQL.after);
    params.push(page.cursor, page.cursor, page.cursor);
  }
  const rows = await query(numbered(SQL.history + " WHERE " + where.join(" AND ") + SQL.order + (page.limit + 1)), params);
  const events = rows.slice(0, page.limit).map((row) => projectRecordEvent(row, identity.key));
  return { ...none, events, nextCursor: rows.length > page.limit ? events[events.length - 1].id : null, previousRecord };
}
`;

/**
 * lib/audit/database.ts: runs Audit Logs' queries on the project's client. Kept apart from
 * lib/audit/queries.ts, which needs no client.
 */
export const writeAuditDatabase = (orm: "prisma" | "pure-sql") =>
  orm === "prisma"
    ? code`
import { prisma } from "@/lib/prisma";
import type { AuditQuery } from "@/lib/audit/queries";

/** Runs one Audit Logs statement on the project's Prisma Client. */
export const auditQuery: AuditQuery = (sql, params) => prisma.$queryRawUnsafe(sql, ...params);
`
    : code`
import { CompiledQuery } from "kysely";
import { db } from "@/lib/db";
import type { AuditQuery } from "@/lib/audit/queries";

/** Runs one Audit Logs statement on the project's Kysely client. */
export const auditQuery: AuditQuery = async (sql, params) =>
  (await db.executeQuery<Record<string, unknown>>(CompiledQuery.raw(sql, params))).rows;
`;

export default writeAuditQueries;
