import { code, imp } from "ts-poet";

const buildBulkSchema = imp("buildBulkSchema@@/lib/crud/bulk-update");
const findBulkModel = imp("findBulkModel@@/lib/crud/bulk-update");
const parseBulkPatch = imp("parseBulkPatch@@/lib/crud/bulk-update");
const parseBulkIds = imp("parseBulkIds@@/lib/crud/bulk-update");
const bulkIdKey = imp("bulkIdKey@@/lib/crud/bulk-update");
const bulkLimitProblem = imp("bulkLimitProblem@@/lib/crud/bulk-update");
const effectiveChanges = imp("effectiveChanges@@/lib/crud/bulk-update");
const plainBulkValue = imp("plainBulkValue@@/lib/crud/bulk-update");
const resolveBulkToday = imp("resolveBulkToday@@/lib/crud/bulk-update");
const usesToday = imp("usesToday@@/lib/crud/bulk-update");
const BULK_ID_FIELD = imp("BULK_ID_FIELD@@/lib/crud/bulk-update");
const BulkAssignment = imp("t:BulkAssignment@@/lib/crud/bulk-update");
const BulkChange = imp("t:BulkChange@@/lib/crud/bulk-update");
const BulkFieldIssue = imp("t:BulkFieldIssue@@/lib/crud/bulk-update");
const ModelBulkConfig = imp("t:ModelBulkConfig@@/lib/crud/bulk-update");
const resolveListQuery = imp("resolveListQuery@@/lib/crud/resolve-filters");
const ResolvedGroup = imp("t:ResolvedGroup@@/lib/crud/resolve-filters");
const filterSchema = imp("filterSchema@@/lib/crud/filter-schema");
const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");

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
  /** The given columns of the matching records, ordered by id. */
  read(where: BulkWhere, columns: string[]): Promise<Record<string, unknown>[]>;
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

  const where: BulkWhere = { filter, ...(within ? { ids: within } : {}) };
  const count = await reader.count(where);
  const problem = ${bulkLimitProblem}(count, limit);
  if (problem) return { status: "oversized", count, limit, message: problem };
  const rows = await reader.read(where, columns);
  // Records can start matching between the count and the read.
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

/** A targeted record as the review shows it. */
export function reviewRow(model: string, row: Record<string, unknown>, changes: ${BulkChange}[]): BulkReviewRow {
  const label = labelColumnOf(model);
  const current: Record<string, unknown> = {};
  for (const change of changes) current[change.field.name] = ${plainBulkValue}(change.field, row[change.field.name]);
  return {
    id: ${bulkIdKey}(row[${BULK_ID_FIELD}]),
    ...(label && row[label] !== null && row[label] !== undefined ? { label: String(row[label]) } : {}),
    current,
    changes: ${effectiveChanges}(changes, row).map((c) => c.field.name),
  };
}

export function proposedChanges(changes: ${BulkChange}[]): BulkProposedChange[] {
  return changes.map((c) => ({ field: c.field.name, label: c.field.label, action: c.action, value: ${plainBulkValue}(c.field, c.value) }));
}

export interface BulkPreviewOptions {
  model: string;
  request: unknown;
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
  const request = parseBulkRequest(options.request);
  const today = attemptToday(request, options.now);
  const patch = ${parseBulkPatch}(config, request.changes, today);
  if (!patch.ok) return { status: "invalid", issues: patch.issues };

  const target = await readTarget(config, request.target, options.reader, reviewColumns(config.model, patch.changes), options.limit);
  if ("status" in target) return target;

  const rows = target.rows.map((row) => reviewRow(config.model, row, patch.changes));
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
`;

export default writeBulkRecords;
