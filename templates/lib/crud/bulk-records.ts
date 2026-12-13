import { code, imp } from "ts-poet";

const buildBulkSchema = imp("buildBulkSchema@@/lib/crud/bulk-update");
const findBulkModel = imp("findBulkModel@@/lib/crud/bulk-update");
const parseBulkPatch = imp("parseBulkPatch@@/lib/crud/bulk-update");
const parseBulkIds = imp("parseBulkIds@@/lib/crud/bulk-update");
const bulkIdKey = imp("bulkIdKey@@/lib/crud/bulk-update");
const bulkLimitProblem = imp("bulkLimitProblem@@/lib/crud/bulk-update");
const effectiveChanges = imp("effectiveChanges@@/lib/crud/bulk-update");
const sameBulkValue = imp("sameBulkValue@@/lib/crud/bulk-update");
const bulkValueKey = imp("bulkValueKey@@/lib/crud/bulk-update");
const parsedTriggers = imp("parsedTriggers@@/lib/parsed-triggers");
const plainBulkValue = imp("plainBulkValue@@/lib/crud/bulk-update");
const resolveBulkToday = imp("resolveBulkToday@@/lib/crud/bulk-update");
const usesToday = imp("usesToday@@/lib/crud/bulk-update");
const parseBulkOverrides = imp("parseBulkOverrides@@/lib/crud/bulk-update");
const rowChanges = imp("rowChanges@@/lib/crud/bulk-update");
const BulkOverrides = imp("t:BulkOverrides@@/lib/crud/bulk-update");
const BulkOverrideAssignment = imp("t:BulkOverrideAssignment@@/lib/crud/bulk-update");
const BULK_ID_FIELD = imp("BULK_ID_FIELD@@/lib/crud/bulk-update");
const BulkAssignment = imp("t:BulkAssignment@@/lib/crud/bulk-update");
const BulkChange = imp("t:BulkChange@@/lib/crud/bulk-update");
const BulkFieldIssue = imp("t:BulkFieldIssue@@/lib/crud/bulk-update");
const ModelBulkConfig = imp("t:ModelBulkConfig@@/lib/crud/bulk-update");
const BulkField = imp("t:BulkField@@/lib/crud/bulk-update");
const resolveListQuery = imp("resolveListQuery@@/lib/crud/resolve-filters");
const ResolvedGroup = imp("t:ResolvedGroup@@/lib/crud/resolve-filters");
const filterSchema = imp("filterSchema@@/lib/crud/filter-schema");
const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const RecordedAuditEvent = imp("t:RecordedAuditEvent@@/lib/audit/context");
const AuditRecordChange = imp("t:AuditRecordChange@@/lib/audit/contract");
const readAuditPayload = imp("readAuditPayload@@/lib/audit/contract");
const uncapturedAuditFields = imp("uncapturedAuditFields@@/lib/audit/contract");
const auditColumnOf = imp("auditColumnOf@@/lib/audit/restore-plan");
const restorePlan = imp("restorePlan@@/lib/audit/restore-plan");

// Written to lib/crud/bulk-records.ts: the Bulk Update workflow both ORMs run, against the small
// reader (and, to commit, writer) each adapter provides (lib/crud/prisma-bulk-update.ts or
// kysely-bulk-update.ts). Server-only in practice, but free of Node and ORM imports. Its result
// types are the contract the REST route and the tRPC procedures share with the panel.
const writeBulkRecords = () => code`

/**
 * Which records an attempt addresses:
 * - "selected": the ids the admin checked in the table, across pages;
 * - "filter": every record matching a filter tree, like the table's filter builder. 'within'
 *   limits a filtered retry to the ids an earlier review fixed, so records that start matching
 *   later are never pulled in.
 */
export type BulkTarget =
  | { mode: "selected"; ids: string[] }
  | { mode: "filter"; filters: Crud.FilterInput; within?: string[] };

/** What a bulk request carries. */
export interface BulkRequest {
  target: BulkTarget;
  changes: ${BulkAssignment}[];
  /** The browser's IANA time zone, which Current date is resolved in. */
  timeZone?: string;
  /** Records that depart from the shared change on some of its fields, by id (see parseBulkOverrides). */
  overrides?: Record<string, ${BulkOverrideAssignment}[]>;
}

/** Why a reviewed record is left out of the attempt. */
export type BulkExclusionReason = "missing" | "not-matching";

export interface BulkExclusion {
  id: string;
  reason: BulkExclusionReason;
}

/** One proposed change, as the review and the result show it (value in plain JSON form). */
export interface BulkProposedChange {
  field: string;
  label: string;
  action: ${BulkAssignment}["action"];
  value: unknown;
}

/** A targeted record as reviewed: its written fields' current values, and what would change. */
export interface BulkReviewRow {
  id: string;
  /** A name the record can be recognized by (its name, title, email, ...), when the model has one. */
  label?: string;
  /** The current value of every field the change writes, in plain JSON form. */
  current: Record<string, unknown>;
  /** The fields an update of this record would actually change; empty when it already matches. */
  changes: string[];
  /** What this record would hold for each field it writes, in plain JSON form: the shared value or its own override. A field it keeps is left out. */
  proposed: Record<string, unknown>;
}

export interface BulkReview {
  model: string;
  target: BulkTarget["mode"];
  /** The Current date this attempt uses, when the change uses it. */
  today?: string;
  changes: BulkProposedChange[];
  /** The exact records the attempt is fixed to, in order. */
  ids: string[];
  rows: BulkReviewRow[];
  excluded: BulkExclusion[];
  counts: { target: number; change: number; match: number; excluded: number };
  /** A filtered review whose filter matches every record of the model. */
  matchesAll: boolean;
  limit: number;
}

export type BulkPreviewResult =
  | { status: "ready"; review: BulkReview }
  /** The shared values (or the target) can't be used as they are; nothing was read. */
  | { status: "invalid"; issues: ${BulkFieldIssue}[] }
  /** More records than one attempt may change. */
  | { status: "oversized"; count: number; limit: number; message: string }
  /** The model can't be bulk updated at all. */
  | { status: "unavailable"; reason: string };

/** A request that can't be handled, with the HTTP status and tRPC code to report it with. */
export class BulkUpdateError extends Error {
  readonly status: 400 | 404 | 409;
  readonly trpcCode: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT";

  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "BulkUpdateError";
    this.status = status;
    this.trpcCode = ({ 400: "BAD_REQUEST", 404: "NOT_FOUND", 409: "CONFLICT" } as const)[status];
  }
}

/** Which records a read or count covers: these ids, matching this filter (both optional). */
export interface BulkWhere {
  ids?: (string | number | bigint)[];
  filter?: ${ResolvedGroup} | null;
}

/** What each adapter provides to read the model's records. */
export interface BulkReader {
  count(where: BulkWhere): Promise<number>;
  /** The given columns of the matching records, ordered by id: at most \`limit\` of them, when given. */
  read(where: BulkWhere, columns: string[], limit?: number): Promise<Record<string, unknown>[]>;
}

const LABEL_CANDIDATES = ["name", "title", "label", "email", "code", "slug"];

let schemaCache: ReturnType<typeof ${buildBulkSchema}> | null = null;

/** Every model's Bulk Update metadata, derived once per server process from lib/parsed-schema.ts. */
export function bulkSchema() {
  return (schemaCache ??= ${buildBulkSchema}(${parsedSchema}));
}

/** The model's config, or a 404 for a model the panel doesn't have. */
export function bulkModel(model: string): ${ModelBulkConfig} {
  const config = ${findBulkModel}(bulkSchema(), model);
  if (!config) throw new BulkUpdateError(404, "Unknown model " + model);
  return config;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function stringIds(raw: unknown, what: string): string[] {
  if (!Array.isArray(raw) || raw.some((id) => typeof id !== "string" && typeof id !== "number")) {
    throw new BulkUpdateError(400, what + " must be a list of record ids");
  }
  return raw.map((id) => String(id));
}

/** Reads a bulk request's shape; field values are checked against the model by parseBulkPatch. */
export function parseBulkRequest(input: unknown): BulkRequest {
  const body = isObject(input) ? input : {};
  const target = isObject(body.target) ? body.target : null;
  if (!target || (target.mode !== "selected" && target.mode !== "filter")) {
    throw new BulkUpdateError(400, 'A bulk request needs a target: { mode: "selected", ids } or { mode: "filter", filters }');
  }
  if (!Array.isArray(body.changes)) throw new BulkUpdateError(400, "changes must be a list of field assignments");
  if (body.timeZone !== undefined && typeof body.timeZone !== "string") throw new BulkUpdateError(400, "timeZone must be an IANA time zone name");

  const parsedTarget: BulkTarget =
    target.mode === "selected"
      ? { mode: "selected", ids: stringIds(target.ids, "ids") }
      : {
          mode: "filter",
          filters: target.filters as Crud.FilterInput,
          ...(target.within !== undefined ? { within: stringIds(target.within, "within") } : {}),
        };
  return {
    target: parsedTarget,
    changes: body.changes as ${BulkAssignment}[],
    ...(typeof body.timeZone === "string" ? { timeZone: body.timeZone } : {}),
    ...(body.overrides !== undefined ? { overrides: body.overrides as Record<string, ${BulkOverrideAssignment}[]> } : {}),
  };
}

/** The attempt's Current date, when its change uses one; null when it doesn't or can't be resolved. */
export function attemptToday(request: BulkRequest, now: Date = new Date()): string | null {
  return ${usesToday}(request.changes) ? ${resolveBulkToday}(request.timeZone ?? "", now) : null;
}

function idsOf(config: ${ModelBulkConfig}, raw: string[]): (string | number | bigint)[] {
  if (!config.available) return [];
  const ids = ${parseBulkIds}(raw, config.idKind);
  if (!ids) throw new BulkUpdateError(400, "Invalid id: " + config.model + " ids are " + (config.idKind === "string" ? "text" : "whole numbers"));
  return ids;
}

/** The resolved filter of a filtered target: an effective condition is required. */
function resolveTargetFilter(model: string, filters: unknown): ${ResolvedGroup} | null {
  const query = ${resolveListQuery}({ filters }, ${filterSchema}, model);
  if (!query.ok) throw new BulkUpdateError(400, query.error);
  return query.filter;
}

/** A name the record can be recognized by, from the first label-like column the model has. */
export function labelColumnOf(model: string): string | null {
  const fields = ${parsedSchema}.models.find((m) => m.name === model)?.fields ?? [];
  return LABEL_CANDIDATES.find((name) => fields.some((f) => f.name === name && !f.isList && !f.isRelation)) ?? null;
}

/** The records an attempt reads: the target's rows, with what it excludes. */
export interface BulkTargetRows {
  rows: Record<string, unknown>[];
  excluded: BulkExclusion[];
  matchesAll: boolean;
}

/**
 * Reads the records a target addresses, within the limit. A selection reads its ids (a deleted
 * record is excluded as missing); a filter reads every matching record, or, for a retry, the
 * matching records among the ids it was fixed to (the others are excluded as no longer matching,
 * or missing). Returns the problem instead when the target is empty, unfiltered or oversized.
 */
export async function readTarget(
  config: ${ModelBulkConfig},
  target: BulkTarget,
  reader: BulkReader,
  columns: string[],
  limit: number,
): Promise<BulkTargetRows | Exclude<BulkPreviewResult, { status: "ready" }>> {
  const keyOf = (row: Record<string, unknown>) => ${bulkIdKey}(row[${BULK_ID_FIELD}]);

  if (target.mode === "selected") {
    const ids = idsOf(config, target.ids);
    if (ids.length === 0) return { status: "invalid", issues: [{ message: "Select at least one record to update" }] };
    const problem = ${bulkLimitProblem}(ids.length, limit, "selected");
    if (problem) return { status: "oversized", count: ids.length, limit, message: problem };
    const rows = await reader.read({ ids }, columns);
    const found = new Set(rows.map(keyOf));
    const byKey = new Map(rows.map((row) => [keyOf(row), row]));
    return {
      // In the order they were selected.
      rows: ids.map((id) => byKey.get(${bulkIdKey}(id))).filter((row): row is Record<string, unknown> => !!row),
      excluded: ids.filter((id) => !found.has(${bulkIdKey}(id))).map((id) => ({ id: ${bulkIdKey}(id), reason: "missing" as const })),
      matchesAll: false,
    };
  }

  const filter = resolveTargetFilter(config.model, target.filters);
  if (!filter) {
    return { status: "invalid", issues: [{ message: "Add at least one filter condition. To change every record, use a condition every record meets." }] };
  }
  const within = target.within ? idsOf(config, target.within) : null;
  if (within && within.length === 0) return { status: "invalid", issues: [{ message: "No records are left to update" }] };
  // A retry's ids come from a review within the limit: a longer list is refused before any query.
  const withinProblem = within ? ${bulkLimitProblem}(within.length, limit) : null;
  if (within && withinProblem) return { status: "oversized", count: within.length, limit, message: withinProblem };

  const where: BulkWhere = { filter, ...(within ? { ids: within } : {}) };
  const count = await reader.count(where);
  const problem = ${bulkLimitProblem}(count, limit);
  if (problem) return { status: "oversized", count, limit, message: problem };
  // Records can start matching between the count and the read: the database returns at most one
  // row past the limit, enough to tell an oversized target.
  const rows = await reader.read(where, columns, limit + 1);
  const lateProblem = ${bulkLimitProblem}(rows.length, limit);
  if (lateProblem) return { status: "oversized", count: rows.length, limit, message: lateProblem };

  const excluded: BulkExclusion[] = [];
  if (within) {
    const found = new Set(rows.map(keyOf));
    const rest = within.filter((id) => !found.has(${bulkIdKey}(id)));
    const existing = rest.length > 0 ? new Set((await reader.read({ ids: rest }, [${BULK_ID_FIELD}])).map(keyOf)) : new Set<string>();
    for (const id of rest) excluded.push({ id: ${bulkIdKey}(id), reason: existing.has(${bulkIdKey}(id)) ? "not-matching" : "missing" });
  }
  const matchesAll = !within && rows.length > 0 && rows.length === (await reader.count({}));
  return { rows, excluded, matchesAll };
}

/** The columns a review reads: the id, a label, and every field the change writes. */
export function reviewColumns(model: string, changes: ${BulkChange}[]): string[] {
  const label = labelColumnOf(model);
  return [...new Set([${BULK_ID_FIELD}, ...(label ? [label] : []), ...changes.map((c) => c.field.name)])];
}

/**
 * A targeted record as the review shows it: its current values of every field the change writes
 * (\`shared\`), and what its own change (\`own\`, the shared one with its overrides) would do.
 */
export function reviewRow(model: string, row: Record<string, unknown>, shared: ${BulkChange}[], own: ${BulkChange}[] = shared): BulkReviewRow {
  const label = labelColumnOf(model);
  const current: Record<string, unknown> = {};
  for (const change of shared) current[change.field.name] = ${plainBulkValue}(change.field, row[change.field.name]);
  const proposed: Record<string, unknown> = {};
  for (const change of own) proposed[change.field.name] = ${plainBulkValue}(change.field, change.value);
  return {
    id: ${bulkIdKey}(row[${BULK_ID_FIELD}]),
    ...(label && row[label] !== null && row[label] !== undefined ? { label: String(row[label]) } : {}),
    current,
    changes: ${effectiveChanges}(own, row).map((c) => c.field.name),
    proposed,
  };
}

/** The request's overrides, checked against the change; the problems when they can't be used. */
function overridesOf(request: BulkRequest, changes: ${BulkChange}[]): ${BulkOverrides} | ${BulkFieldIssue}[] {
  const parsed = ${parseBulkOverrides}(changes, request.overrides);
  return parsed.ok ? parsed.overrides : parsed.issues;
}

export function proposedChanges(changes: ${BulkChange}[]): BulkProposedChange[] {
  return changes.map((c) => ({ field: c.field.name, label: c.field.label, action: c.action, value: ${plainBulkValue}(c.field, c.value) }));
}

export interface BulkPreviewOptions {
  model: string;
  request: unknown;
  /** The model's custom update rules; null while they still have to be integrated (see BulkUpdateRules). */
  rules: BulkUpdateRules | null;
  /** The most records one attempt may change (lib/crud/bulk-update.ts readBulkUpdateLimit). */
  limit: number;
  reader: BulkReader;
  /** When Current date is resolved; tests pin it. */
  now?: Date;
}

/**
 * The read-only review of a bulk change: the exact records it targets, their current values for
 * the fields it writes, the values it proposes, and how many records would change, already match
 * or are excluded. Nothing is written. The review's ids and current values are what a confirmed
 * attempt is checked against.
 */
export async function previewBulkUpdate(options: BulkPreviewOptions): Promise<BulkPreviewResult> {
  const config = bulkModel(options.model);
  if (!config.available) return { status: "unavailable", reason: config.reason };
  if (!options.rules) return { status: "unavailable", reason: rulesPendingReason(config.model) };
  const request = parseBulkRequest(options.request);
  const today = attemptToday(request, options.now);
  const patch = ${parseBulkPatch}(config, request.changes, today);
  if (!patch.ok) return { status: "invalid", issues: patch.issues };

  const overrides = overridesOf(request, patch.changes);
  if (Array.isArray(overrides)) return { status: "invalid", issues: overrides };

  const target = await readTarget(config, request.target, options.reader, reviewColumns(config.model, patch.changes), options.limit);
  if ("status" in target) return target;

  const rows = target.rows.map((row) =>
    reviewRow(config.model, row, patch.changes, ${rowChanges}(patch.changes, overrides, ${bulkIdKey}(row[${BULK_ID_FIELD}]))),
  );
  const change = rows.filter((row) => row.changes.length > 0).length;
  return {
    status: "ready",
    review: {
      model: config.model,
      target: request.target.mode,
      ...(today ? { today } : {}),
      changes: proposedChanges(patch.changes),
      ids: rows.map((row) => row.id),
      rows,
      excluded: target.excluded,
      counts: { target: rows.length, change, match: rows.length - change, excluded: target.excluded.length },
      matchesAll: target.matchesAll,
      limit: options.limit,
    },
  };
}

/**
 * A model's own update rules, which Bulk Update runs inside its transaction. A generated handler
 * passes an empty set (the panel's own checks are always applied). A model whose single-record
 * update handler was customized (its protected route or handler file) passes null until the same
 * rules are added here, and Bulk Update stays unavailable for it until then.
 */
export interface BulkUpdateRules<Tx = any> {
  /**
   * Called for each record the attempt would change, inside the transaction and before anything is
   * written: \`before\` holds the record's current values of the written fields, \`changes\` the
   * values it would get. Return a message to refuse the record (nothing is written), or null.
   */
  checkRow?(tx: Tx, row: { id: string; before: Record<string, unknown>; changes: Record<string, unknown> }): Promise<string | null> | string | null;
}

export function rulesPendingReason(model: string): string {
  return "Bulk Update is off for " + model + " until its custom update rules are added to its bulk handler (BULK_RULES)";
}

/** What a confirmed attempt carries back from its review: the fixed ids and the values it showed. */
export interface BulkReviewed {
  ids: string[];
  /** The Current date the review showed, when the change uses it. */
  today?: string;
  /** Per reviewed id, the written fields' values the review showed (BulkReviewRow.current). */
  current: Record<string, Record<string, unknown>>;
}

/** Why a reviewed record stops a confirmed attempt. */
/** "skipped": the database applied no update to the record, though it still held the reviewed values (a trigger can do that). */
export type BulkConflictReason = "missing" | "not-matching" | "changed" | "collision" | "rejected" | "skipped";

export interface BulkConflict {
  id: string;
  reason: BulkConflictReason;
  message: string;
  /** For "changed": each written field that changed since the review, with the latest value and the proposed one. */
  fields?: { field: string; reviewed: unknown; latest: unknown; proposed: unknown }[];
  /** For "collision": the other reviewed records that would hold the same unique value. */
  with?: string[];
}

export type BulkCommitResult =
  | {
      status: "updated";
      model: string;
      today?: string;
      /** Records whose update committed, in review order. */
      updated: string[];
      /** Records that already held every value, so nothing was written to them. */
      matching: string[];
      /** Per updated record, the fields written to it (those it didn't already hold). */
      written: Record<string, string[]>;
      /**
       * Updated records whose stored values, read back in the same transaction, differ from the
       * submitted ones (a trigger or the column's type changed them). They still count as updated.
       */
      stored?: BulkStoredDifference[];
      /**
       * The enabled triggers on the table that can change a row as it is updated, from the last
       * verified trigger catalog; given only with \`stored\` differences and when the catalog names them.
       */
      triggers?: string[];
      /**
       * Whether at least one updated record has enough captured values to revert its part of this
       * update in History. Absent when nothing was audited.
       */
      revertible?: boolean;
      counts: { updated: number; match: number };
    }
  /** Nothing was written: these reviewed records need the admin's decision. */
  | { status: "conflict"; conflicts: BulkConflict[] }
  /** Nothing was written: the database refused the update without naming a record. */
  | { status: "failed"; message: string }
  /** Nothing was written: local midnight passed since the review, so Current date changed. */
  | { status: "date-changed"; reviewed: string | null; today: string }
  | Exclude<BulkPreviewResult, { status: "ready" }>;

/** What each adapter does inside a confirmed attempt's transaction. */
/** An updated record whose stored values differ from the submitted ones (plain JSON values). */
export interface BulkStoredDifference {
  id: string;
  fields: { field: string; submitted: unknown; stored: unknown }[];
}

/**
 * The table an update wrote, as its database identifies it: the schema it resolved to (null on
 * SQLite, whose catalog has none) and its name, compared the way the database compares table names.
 */
export interface BulkTableIdentity {
  schema: string | null;
  name: string;
  caseInsensitive: boolean;
}

/**
 * Reads an adapter's identity query (see BULK_TABLE_IDENTITY_SQL) into the table's identity: null
 * when the database didn't resolve the table, or for a database without a trigger catalog.
 */
export function bulkTableIdentity(dialect: string, name: string, rows: Record<string, unknown>[]): BulkTableIdentity | null {
  if (dialect === "sqlite") return { schema: null, name, caseInsensitive: true };
  const row = rows[0];
  if (!row || typeof row.db_schema !== "string") return null;
  // MySQL compares table names case-insensitively unless lower_case_table_names is 0.
  if (dialect === "mysql") return { schema: row.db_schema, name, caseInsensitive: Number(row.lower_names) !== 0 };
  if (dialect === "postgresql") return { schema: row.db_schema, name, caseInsensitive: false };
  return null;
}

/**
 * What each database answers to identify a table, for bulkTableIdentity (with the table's name as
 * the one parameter on PostgreSQL). PostgreSQL resolves the name the way the panel's own queries
 * do, through the connection's search path; MySQL's catalog covers only the current database.
 */
export const BULK_TABLE_IDENTITY_SQL = {
  postgresql:
    "SELECT n.nspname AS db_schema FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = to_regclass(quote_ident($1))",
  mysql: "SELECT DATABASE() AS db_schema, @@lower_case_table_names AS lower_names",
} as const;

/**
 * The enabled triggers that run when the identified table is updated, from the last verified
 * catalog (managed audit triggers only record changes, so they are left out). Any timing counts: a
 * BEFORE trigger rewrites the new row, and an AFTER trigger (the only kind SQLite can use for it)
 * updates it again. A trigger counts only on the same schema and table, the name compared by the
 * database's rules. Empty when the catalog isn't verified, has none, or the table couldn't be
 * identified: the cause of a stored difference is named only when it is established.
 */
export function updateTriggersOn(table: BulkTableIdentity | null, state: Triggers.ParsedTriggers = ${parsedTriggers}): string[] {
  if (!table || state.status !== "verified") return [];
  const sameName = (name: string) => (table.caseInsensitive ? name.toLowerCase() === table.name.toLowerCase() : name === table.name);
  return state.catalog.triggers
    .filter((t) => (t.schema ?? null) === table.schema && sameName(t.table))
    .filter((t) => t.enabled !== false && t.events.includes("UPDATE"))
    .filter((t) => !(t.ownership.managed && t.ownership.kind === "audit"))
    .map((t) => t.name);
}

export interface BulkStore {
  /** Reads (and, where the database supports it, locks) the targeted rows. */
  reader: BulkReader;
  /**
   * Writes \`values\` (canonical, see readBulkValue) to the record, and returns whether the database
   * updated it: false when the statement succeeded without updating the row (a trigger skipped
   * it), which rolls the attempt back. \`guard\` is the record as read in this transaction (and the
   * filter, for a filtered target): an adapter that can't lock rows writes only while the record
   * still holds it, and also returns false when it no longer does.
   */
  update(id: string | number | bigint, values: Record<string, unknown>, guard: { row: Record<string, unknown>; where: BulkWhere }): Promise<boolean>;
  /** The transaction, as custom rules (BulkUpdateRules.checkRow) receive it. */
  tx: unknown;
  /** Identifies the model's table in this transaction, to name its triggers (see bulkTableIdentity). */
  table(): Promise<BulkTableIdentity | null>;
}

export interface BulkCommitOptions {
  model: string;
  request: unknown;
  limit: number;
  rules: BulkUpdateRules | null;
  /** Reads outside the transaction, to explain a guarded write that found its record changed. */
  reader: BulkReader;
  /** Why this database can't run the attempt atomically, or null when it can. */
  unsupported?(): Promise<string | null>;
  /**
   * Runs the work in one database transaction, rolled back if it throws. \`recorded\` receives the
   * audit events the transaction recorded, once it commits.
   */
  transaction<T>(work: (store: BulkStore) => Promise<T>, recorded?: (events: ${RecordedAuditEvent}[]) => void): Promise<T>;
  /** The adapter's reading of a constraint error. */
  describeError(err: unknown): { kind: "unique" | "reference"; detail?: string } | null;
  now?: Date;
}

/** Reads the reviewed part of a commit request. */
export function parseBulkReviewed(input: unknown): BulkReviewed {
  const body = isObject(input) ? input : {};
  const reviewed = isObject(body.reviewed) ? body.reviewed : null;
  if (!reviewed || !isObject(reviewed.current)) {
    throw new BulkUpdateError(400, "A confirmed update needs the review it confirms: reviewed { ids, current }");
  }
  if (reviewed.today !== undefined && typeof reviewed.today !== "string") throw new BulkUpdateError(400, "reviewed.today must be a date");
  const current: Record<string, Record<string, unknown>> = {};
  for (const [id, values] of Object.entries(reviewed.current)) {
    if (!isObject(values)) throw new BulkUpdateError(400, "reviewed.current must hold each record's reviewed values");
    current[id] = values;
  }
  return {
    ids: stringIds(reviewed.ids, "reviewed.ids"),
    ...(typeof reviewed.today === "string" ? { today: reviewed.today } : {}),
    current,
  };
}

// Thrown inside the transaction to roll it back with what stopped it.
class RowWriteFailure extends Error {
  constructor(readonly id: string, readonly cause: unknown) {
    super("A bulk row write failed");
  }
}
/** A write that updated no row: the record changed (a guarded write) or the database skipped it. */
class RowNotWritten extends Error {
  constructor(readonly id: string) {
    super("A bulk row write updated no row");
  }
}

function changedFields(
  changes: ${BulkChange}[],
  reviewed: Record<string, unknown>,
  row: Record<string, unknown>,
): NonNullable<BulkConflict["fields"]> {
  return changes
    .filter((change) => !${sameBulkValue}(change.field, reviewed[change.field.name], row[change.field.name]))
    .map((change) => ({
      field: change.field.name,
      reviewed: ${plainBulkValue}(change.field, reviewed[change.field.name]),
      latest: ${plainBulkValue}(change.field, row[change.field.name]),
      proposed: ${plainBulkValue}(change.field, change.value),
    }));
}

function changedConflict(id: string, fields: NonNullable<BulkConflict["fields"]>): BulkConflict {
  return { id, reason: "changed", message: "Changed since the review: " + fields.map((f) => f.field).join(", "), fields };
}

const EXCLUSION_MESSAGES: Record<BulkExclusionReason, string> = {
  missing: "No longer exists",
  "not-matching": "No longer matches the filter",
};

/**
 * Records of the batch that would end up holding the same value of a single-column unique field:
 * each record's own value where it writes the field (an override included), its current one where
 * it keeps it. Every record of a shared value is involved, including one that already holds it;
 * a group only matters when one of its records writes the value. NULLs never collide.
 */
function collisions(rows: Record<string, unknown>[], shared: ${BulkChange}[], changesOf: (id: string) => ${BulkChange}[]): BulkConflict[] {
  const conflicts = new Map<string, BulkConflict>();
  for (const sharedChange of shared) {
    const field = sharedChange.field;
    if (!field.unique) continue;
    const holders = new Map<string, { id: string; writes: boolean }[]>();
    for (const row of rows) {
      const id = ${bulkIdKey}(row[${BULK_ID_FIELD}]);
      const own = changesOf(id).find((c) => c.field.name === field.name);
      const final = own ? own.value : row[field.name];
      if (final === null || final === undefined) continue;
      const key = ${bulkValueKey}(field, final);
      holders.set(key, [...(holders.get(key) ?? []), { id, writes: !!own }]);
    }
    for (const group of holders.values()) {
      if (group.length < 2 || !group.some((holder) => holder.writes)) continue;
      for (const { id } of group) {
        const others = group.map((holder) => holder.id).filter((other) => other !== id);
        const existing = conflicts.get(id);
        conflicts.set(id, {
          id,
          reason: "collision",
          message: (existing ? existing.message + "; " : "") + field.label + " must be unique, and records " + others.join(", ") + " would get the same value",
          with: [...new Set([...(existing?.with ?? []), ...others])],
        });
      }
    }
  }
  return [...conflicts.values()];
}

function constraintMessage(described: { kind: "unique" | "reference"; detail?: string }, fields: ${BulkField}[]): string {
  const labels = described.detail
    ?.split(",")
    .map((column) => fields.find((f) => f.name === column.trim())?.label ?? column.trim())
    .join(", ");
  return described.kind === "unique"
    ? "Another record already has this " + (labels ?? "unique value")
    : "Refers to a record that doesn't exist" + (labels ? " (" + labels + ")" : "");
}

function hasRevertibleRecord(result: Extract<BulkCommitResult, { status: "updated" }>, events: ${RecordedAuditEvent}[]): boolean {
  const model = ${parsedSchema}.models.find((candidate) => candidate.name === result.model);
  const key = model?.fields.find((field) => field.isId);
  if (!model || !key) return false;
  const table = model.mapName ?? model.name;
  const keyColumn = ${auditColumnOf}(key);
  const updated = new Set(result.updated);

  return events.some((event) => {
    if (event.tableName !== table || event.operation !== "UPDATE" || event.captureMode !== "Detailed") return false;
    const read = ${readAuditPayload}(event.payload);
    if (!read.ok) return false;

    const byId = new Map<string, ${AuditRecordChange}[]>();
    for (const change of read.payload.records ?? []) {
      const id = change.key[keyColumn];
      if (!updated.has(id)) continue;
      const own = byId.get(id);
      if (own) own.push(change);
      else byId.set(id, [change]);
    }

    for (const [id, changes] of byId) {
      const previous = changes.map((change) => change.before?.[keyColumn]).find((key) => key != null && String(key) !== id);
      const plan = ${restorePlan}(result.model, {
        operation: "UPDATE",
        changes,
        uncapturedFields: ${uncapturedAuditFields}(changes),
        payloadError: null,
        batchFields: null,
        keyChangedFrom: previous == null ? null : String(previous),
      });
      if (!plan.ok) continue;
      const captured = new Set(plan.fields.map((field) => field.field));
      if (result.written[id].every((field) => captured.has(field))) return true;
    }
    return false;
  });
}

/**
 * Commits a reviewed bulk change, all or nothing, in one transaction. Inside it the reviewed
 * records are read again (locked where the database can): a record that is gone, stopped matching
 * the filter, or whose written fields changed since the review stops the attempt, as do unique
 * values the batch would share and the model's own rules. Records that already hold every value
 * are skipped, so their timestamps and triggers stay untouched. A record the database refuses is
 * named when its own statement failed; otherwise the attempt fails as a whole. Nothing is ever
 * written to find out which record a failure belongs to.
 */
export async function commitBulkUpdate(options: BulkCommitOptions): Promise<BulkCommitResult> {
  const config = bulkModel(options.model);
  if (!config.available) return { status: "unavailable", reason: config.reason };
  if (!options.rules) return { status: "unavailable", reason: rulesPendingReason(config.model) };
  const rules = options.rules;
  const request = parseBulkRequest(options.request);
  const reviewed = parseBulkReviewed(options.request);

  const today = attemptToday(request, options.now);
  if (${usesToday}(request.changes) && today && today !== (reviewed.today ?? null)) {
    return { status: "date-changed", reviewed: reviewed.today ?? null, today };
  }
  const patch = ${parseBulkPatch}(config, request.changes, today);
  if (!patch.ok) return { status: "invalid", issues: patch.issues };
  const changes = patch.changes;
  const overrides = overridesOf(request, changes);
  if (Array.isArray(overrides)) return { status: "invalid", issues: overrides };
  const changesOf = (id: string) => ${rowChanges}(changes, overrides, id);

  if (reviewed.ids.length === 0) return { status: "invalid", issues: [{ message: "No records are left to update" }] };
  for (const id of reviewed.ids) {
    const values = reviewed.current[id];
    const missing = changes.find((change) => !values || !(change.field.name in values));
    if (missing) throw new BulkUpdateError(400, "Review the change again: the review doesn't show " + missing.field.label + " for record " + id);
  }

  const unsupported = await options.unsupported?.();
  if (unsupported) return { status: "unavailable", reason: unsupported };

  // The reviewed ids are the whole target; a filtered attempt also keeps only those still matching.
  const target: BulkTarget =
    request.target.mode === "selected"
      ? { mode: "selected", ids: reviewed.ids }
      : { mode: "filter", filters: request.target.filters, within: reviewed.ids };
  const filter = target.mode === "filter" ? resolveTargetFilter(config.model, target.filters) : null;
  const columns = reviewColumns(config.model, changes);

  let events: ${RecordedAuditEvent}[] = [];
  try {
    const result = await options.transaction(async (store): Promise<BulkCommitResult> => {
      const read = await readTarget(config, target, store.reader, columns, options.limit);
      if ("status" in read) return read;

      const conflicts: BulkConflict[] = read.excluded.map((e) => ({ id: e.id, reason: e.reason, message: EXCLUSION_MESSAGES[e.reason] }));
      for (const row of read.rows) {
        const id = ${bulkIdKey}(row[${BULK_ID_FIELD}]);
        // Only the fields this record writes: one it keeps may have changed freely.
        const fields = changedFields(changesOf(id), reviewed.current[id], row);
        if (fields.length > 0) conflicts.push(changedConflict(id, fields));
      }
      if (conflicts.length > 0) return { status: "conflict", conflicts };

      const pending = read.rows.map((row) => {
        const id = ${bulkIdKey}(row[${BULK_ID_FIELD}]);
        return { row, id, write: ${effectiveChanges}(changesOf(id), row) };
      });
      const changing = pending.filter((p) => p.write.length > 0);
      conflicts.push(...collisions(read.rows, changes, changesOf));
      for (const p of changing) {
        const before = Object.fromEntries(p.write.map((c) => [c.field.name, ${plainBulkValue}(c.field, p.row[c.field.name])]));
        const after = Object.fromEntries(p.write.map((c) => [c.field.name, ${plainBulkValue}(c.field, c.value)]));
        const refusal = await rules.checkRow?.(store.tx, { id: p.id, before, changes: after });
        if (refusal) conflicts.push({ id: p.id, reason: "rejected", message: refusal });
      }
      if (conflicts.length > 0) return { status: "conflict", conflicts };

      const where: BulkWhere = { filter };
      for (const p of changing) {
        const values = Object.fromEntries(p.write.map((c) => [c.field.name, c.value]));
        let written: boolean;
        try {
          written = await store.update(p.row[${BULK_ID_FIELD}] as string | number | bigint, values, { row: p.row, where });
        } catch (err) {
          throw new RowWriteFailure(p.id, err);
        }
        if (!written) throw new RowNotWritten(p.id);
      }
      const updated = changing.map((p) => p.id);
      const matching = pending.filter((p) => p.write.length === 0).map((p) => p.id);
      const stored = await storedDifferences(config, store.reader, changing);
      const triggers = stored.length > 0 ? updateTriggersOn(await store.table()) : [];
      return {
        status: "updated",
        model: config.model,
        ...(today ? { today } : {}),
        updated,
        matching,
        written: Object.fromEntries(changing.map((p) => [p.id, p.write.map((c) => c.field.name)])),
        ...(stored.length > 0 ? { stored } : {}),
        ...(triggers.length > 0 ? { triggers } : {}),
        counts: { updated: updated.length, match: matching.length },
      };
    }, (recorded) => {
      events = recorded;
    });
    if (result.status !== "updated" || events.length === 0) return result;
    return { ...result, revertible: hasRevertibleRecord(result, events) };
  } catch (err) {
    if (err instanceof RowWriteFailure) {
      const described = options.describeError(err.cause);
      if (described) return { status: "conflict", conflicts: [{ id: err.id, reason: "rejected", message: constraintMessage(described, changes.map((c) => c.field)) }] };
      // The driver's message can carry hosts, credentials or row values, so it stays in the server log.
      console.error("Bulk update was refused", err.cause);
      return { status: "failed", message: "The database refused the update, so nothing was changed. Try again, or cancel." };
    }
    if (err instanceof RowNotWritten) {
      return { status: "conflict", conflicts: [await explainChangedRow(options.reader, config, err.id, filter, changesOf(err.id), reviewed)] };
    }
    throw err;
  }
}

/**
 * The written records read back inside the attempt's transaction (after any trigger ran), compared
 * with what was submitted the way the review compares values (bulkValueKey).
 */
async function storedDifferences(
  config: ${ModelBulkConfig},
  reader: BulkReader,
  written: { id: string; write: ${BulkChange}[] }[],
): Promise<BulkStoredDifference[]> {
  if (written.length === 0) return [];
  const fields = [...new Set(written.flatMap((p) => p.write.map((c) => c.field.name)))];
  const rows = await reader.read({ ids: idsOf(config, written.map((p) => p.id)) }, [${BULK_ID_FIELD}, ...fields]);
  const byId = new Map(rows.map((row) => [${bulkIdKey}(row[${BULK_ID_FIELD}]), row]));
  const differences: BulkStoredDifference[] = [];
  for (const p of written) {
    const row = byId.get(p.id);
    // A row gone by now was removed by a trigger of this same update: nothing to compare.
    if (!row) continue;
    const fields = p.write
      .filter((c) => ${bulkValueKey}(c.field, row[c.field.name]) !== ${bulkValueKey}(c.field, c.value))
      .map((c) => ({ field: c.field.name, submitted: ${plainBulkValue}(c.field, c.value), stored: ${plainBulkValue}(c.field, row[c.field.name]) }));
    if (fields.length > 0) differences.push({ id: p.id, fields });
  }
  return differences;
}

/**
 * Why a write updated no row: read again, outside the rolled-back attempt. A record that still
 * holds the reviewed values and matches was skipped by the database itself.
 */
async function explainChangedRow(
  reader: BulkReader,
  config: ${ModelBulkConfig},
  id: string,
  filter: ${ResolvedGroup} | null,
  changes: ${BulkChange}[],
  reviewed: BulkReviewed,
): Promise<BulkConflict> {
  const ids = idsOf(config, [id]);
  const columns = [${BULK_ID_FIELD}, ...changes.map((c) => c.field.name)];
  const [row] = await reader.read({ ids }, columns);
  if (!row) return { id, reason: "missing", message: EXCLUSION_MESSAGES.missing };
  if (filter && (await reader.count({ ids, filter })) === 0) return { id, reason: "not-matching", message: EXCLUSION_MESSAGES["not-matching"] };
  const fields = changedFields(changes, reviewed.current[id], row);
  return fields.length > 0
    ? changedConflict(id, fields)
    : { id, reason: "skipped", message: "The database didn't apply this record's update, though it still held the reviewed values (a trigger may have skipped it)" };
}
`;

const BulkUpdateRulesType = imp("t:BulkUpdateRules@@/lib/crud/bulk-records");

/**
 * The BULK_RULES declaration of a model's bulk handler: the project's own update rules, which
 * Bulk Update runs inside its transaction. \`pending\` when the model's single-record update handler
 * is protected (customized): Bulk Update then stays off for the model until those rules are added
 * here, so it can't bypass them.
 */
export const writeBulkRulesDeclaration = (pending: boolean) =>
  pending
    ? code`
// This model's record route is protected in acaraje-design.json, so its update handler may enforce
// rules of its own. Bulk Update stays off for the model until the same rules are added here, e.g.
//   const BULK_RULES: BulkUpdateRules | null = { checkRow: (tx, { id, before, changes }) => null };
// and this file is protected too.
const BULK_RULES: ${BulkUpdateRulesType} | null = null;
`
    : code`
// Bulk Update's hook for this model's own update rules (see BulkUpdateRules): checkRow runs inside
// the attempt's transaction for every record it would change, and can refuse one.
const BULK_RULES: ${BulkUpdateRulesType} | null = {};
`;

export default writeBulkRecords;
