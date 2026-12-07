import { code } from "ts-poet";

// Written to lib/crud/duplication.ts. Pure, no Node or ORM imports, so the duplicate handlers
// (REST and tRPC, Prisma and Kysely) and the table's duplication controls share one policy.
const writeDuplication = () => code`

/**
 * Record duplication rules: what a copy of a record carries over and what the normal create flow
 * generates again for each copy. Everything here is derived from the parsed schema
 * (lib/parsed-schema.ts on the server, /api/schemas in the browser), for Prisma and pure-SQL
 * schemas alike.
 */

/** What a field needs to be read as for duplication — a subset of Schema.Field and PrismaSchema.PrismaField. */
export interface DuplicationFieldLike {
  name: string;
  type: string;
  isRequired: boolean;
  isList: boolean;
  isId: boolean;
  isUnique: boolean;
  hasDefault: boolean;
  defaultValue?: string;
  isRelation: boolean;
  relationFields?: string[];
  attributes: string[];
  rawLine?: string;
}

export interface DuplicationModelLike {
  name: string;
  fields: DuplicationFieldLike[];
  indexes: string[];
}

export interface DuplicationSchemaLike {
  models: DuplicationModelLike[];
  datasource?: { provider: string } | null;
  relations?: { from: string; to: string; columnPairs?: { from: string; to: string }[] }[];
}

/**
 * Why a column is left out of a copy:
 * - "primary-key": the copy gets its own key from the create flow.
 * - "generated": the database or Prisma generates it per record (timestamps, uuid/cuid, sequences).
 * - "audit": who/when bookkeeping (createdBy, deletedAt, ...) that describes the source, not the copy.
 * - "credential": passwords, hashes, tokens and secrets are never cloned silently.
 * - "unique": an individually unique value can't repeat, so the create flow (or the user) supplies it.
 */
export type DuplicationOmitReason = "primary-key" | "generated" | "audit" | "credential" | "unique";

/** One writable column of a copy, keyed like the create form (relation fields write through their FK column). */
export interface DuplicationColumn {
  key: string;
  /** Copied from the source, or left for the create flow / the user to fill. */
  copy: boolean;
  /** Edit before may set it. False for what the create flow must always generate per copy: a
   *  generated key, generated values and timestamps, and audit fields. Unique values, credentials
   *  and references stay editable, since that's how a blocked copy gets fixed. */
  editable: boolean;
  omitReason?: DuplicationOmitReason;
  /** A value is required and nothing (default, generator) supplies one when it is omitted. */
  needsValue: boolean;
  /** The column accepts NULL. */
  nullable: boolean;
  /** No two records may share a value: a single primary key or an individually unique column. */
  unique: boolean;
  /** Set for a foreign-key column: the model and column it references (when known) and whether
   *  the link is exclusive (a unique FK, i.e. one-to-one), in which case it stays with the source. */
  reference?: { target?: string; targetColumn?: string; exclusive: boolean };
}

export interface DuplicationPlan {
  model: string;
  columns: DuplicationColumn[];
  /** Multi-column unique constraints (and composite primary keys), by column key. Their copied
   *  values stay editable; a copy that repeats all of them conflicts with its source. */
  compositeUniques: string[][];
}

const GENERATED_DEFAULT_PREFIXES = [
  // Prisma (defaultValue is read up to the first ")", so "uuid()" arrives as "uuid(")
  "uuid(", "cuid(", "nanoid(", "ulid(", "autoincrement(", "now(", "dbgenerated(",
  // SQL
  "current_timestamp", "current_date", "current_time", "localtimestamp", "gen_random_uuid(",
  "uuid_generate", "(uuid(", "(datetime(", "datetime(", "(strftime(", "strftime(", "(date(",
  "(time(", "(julianday(", "(random(", "random(", "(lower(hex(randomblob",
];

const SERIAL_TYPES = new Set(["SERIAL", "BIGSERIAL", "SMALLSERIAL"]);

const TIMESTAMP_NAMES = new Set(["createdat", "updatedat", "created_at", "updated_at"]);

const AUDIT_NAMES = new Set([
  "createdby", "createdbyid", "updatedby", "updatedbyid", "deletedat", "deletedby", "deletedbyid",
  "created_by", "created_by_id", "updated_by", "updated_by_id", "deleted_at", "deleted_by", "deleted_by_id",
]);

function baseType(type: string): string {
  return type.replace(/\\(.*\\)/, "").trim().toUpperCase();
}

function isSqlForeignKey(field: DuplicationFieldLike): boolean {
  return field.isRelation && (field.relationFields ?? []).includes(field.name);
}

/** A Prisma relation field, or a pure-SQL FK column: both write through their FK column(s). */
function formKeyOf(field: DuplicationFieldLike): string {
  return field.isRelation ? (field.relationFields?.[0] ?? field.name) : field.name;
}

/** Whether the database or Prisma generates the field's value on insert, per record. */
export function isGeneratedField(field: DuplicationFieldLike, provider?: string, singleIntegerKey = false): boolean {
  if (field.attributes.some((a) => a === "@updatedAt" || a === "@auto-increment")) return true;
  if (SERIAL_TYPES.has(baseType(field.type))) return true;
  if (field.rawLine && /\\bGENERATED\\s+(ALWAYS|BY\\s+DEFAULT)\\b/i.test(field.rawLine)) return true;
  const def = (field.defaultValue ?? "").trim().toLowerCase();
  if (def && GENERATED_DEFAULT_PREFIXES.some((p) => def.startsWith(p))) return true;
  // SQLite: a lone INTEGER PRIMARY KEY is the rowid, assigned on insert.
  if (provider === "sqlite" && field.isId && singleIntegerKey && baseType(field.type) === "INTEGER") return true;
  return false;
}

export function isAuditField(field: { name: string }): boolean {
  return AUDIT_NAMES.has(field.name.toLowerCase());
}

export function isCredentialField(field: { name: string }): boolean {
  return /password|passwd|secret|token/i.test(field.name) || /hash$/i.test(field.name);
}

function cleanColumnList(raw: string): string[] {
  return raw
    .split(",")
    // Prisma sort/length arguments ("name(sort: Desc)") and SQL quoting/ordering ("\\"name\\" DESC").
    .map((c) => c.replace(/\\(.*$/, "").replace(/\\s+(ASC|DESC)$/i, "").trim().replace(/^[\`"[]|[\`"\\]]$/g, ""))
    .filter(Boolean);
}

/**
 * Unique column sets declared at model/table level: Prisma's @@unique and @@id, and SQL UNIQUE
 * and PRIMARY KEY table constraints (also MySQL's UNIQUE KEY/INDEX). Column-level @unique/UNIQUE is
 * already on the field (isUnique).
 */
export function uniqueColumnSets(model: DuplicationModelLike): { columns: string[]; primary: boolean }[] {
  const sets: { columns: string[]; primary: boolean }[] = [];
  for (const index of model.indexes) {
    const prisma = index.match(/^@@(unique|id)\\(\\s*(?:fields:\\s*)?\\[([^\\]]*)\\]/);
    if (prisma) {
      sets.push({ columns: cleanColumnList(prisma[2]), primary: prisma[1] === "id" });
      continue;
    }
    const sql = index
      .replace(/^CONSTRAINT\\s+[\`"[]?\\w+[\`"\\]]?\\s+/i, "")
      .match(/^(UNIQUE(?:\\s+(?:KEY|INDEX)(?:\\s+[\`"[]?\\w+[\`"\\]]?)?)?|PRIMARY\\s+KEY)\\s*\\(([^)]*)\\)/i);
    if (sql) sets.push({ columns: cleanColumnList(sql[2]), primary: /^PRIMARY/i.test(sql[1]) });
  }
  return sets;
}

/**
 * The duplication plan for one model: every column a copy can write, whether it is copied from
 * the source or left to the create flow, and the composite unique constraints a copy can hit.
 * Collections (list relations, many-to-many links) and relation fields without an FK column on
 * this side are not columns of the record, so a copy never carries them.
 */
export function planDuplication(schema: DuplicationSchemaLike, modelName: string): DuplicationPlan | null {
  const model = schema.models.find((m) => m.name === modelName);
  if (!model) return null;
  const provider = schema.datasource?.provider;

  const sets = uniqueColumnSets(model);
  const singleUnique = new Set(sets.filter((s) => s.columns.length === 1).map((s) => s.columns[0]));
  const compositeUniques = sets.filter((s) => s.columns.length > 1).map((s) => s.columns);
  // A composite primary key behaves like a composite unique constraint: its values are copied and
  // must be changed, rather than omitted the way a single generated key is.
  // A table-level SQL PRIMARY KEY is both an index entry and isId on its columns: keep it once.
  const keyFields = model.fields.filter((f) => f.isId);
  const keyColumns = keyFields.map((f) => f.name);
  if (keyFields.length > 1 && !compositeUniques.some((set) => set.join(",") === keyColumns.join(","))) {
    compositeUniques.push(keyColumns);
  }
  const compositeKeyColumns = new Set(keyFields.length > 1 ? keyColumns : []);
  const singleIntegerKey = keyFields.length === 1;

  // FK column -> referenced model and column, from Prisma relation fields and SQL column pairs.
  const targets = new Map<string, { target: string; targetColumn?: string }>();
  for (const field of model.fields) {
    if (field.isRelation && !field.isList && !isSqlForeignKey(field)) {
      const relation = field.attributes.find((a) => a.startsWith("@relation(")) ?? "";
      const references = relation.match(/references:\\s*\\[([^\\]]*)\\]/);
      const referenced = references ? cleanColumnList(references[1]) : [];
      (field.relationFields ?? []).forEach((column, i) => {
        targets.set(column, { target: field.type, ...(referenced[i] ? { targetColumn: referenced[i] } : {}) });
      });
    }
  }
  for (const rel of schema.relations ?? []) {
    if (rel.from !== model.name) continue;
    for (const pair of rel.columnPairs ?? []) targets.set(pair.from, { target: rel.to, targetColumn: pair.to });
  }

  const columns = new Map<string, DuplicationColumn>();
  for (const field of model.fields) {
    if (field.isList) continue;
    // A Prisma relation field is the FK column seen through the relation; the column itself is
    // also a field, and is what the plan describes.
    if (field.isRelation && !isSqlForeignKey(field)) continue;
    const key = formKeyOf(field);
    if (columns.has(key)) continue;

    const generated = isGeneratedField(field, provider, singleIntegerKey);
    const unique = field.isUnique || singleUnique.has(field.name);
    let omitReason: DuplicationOmitReason | undefined;
    if (field.isId && !compositeKeyColumns.has(field.name)) omitReason = "primary-key";
    else if (generated || TIMESTAMP_NAMES.has(field.name.toLowerCase())) omitReason = "generated";
    else if (isAuditField(field)) omitReason = "audit";
    else if (isCredentialField(field)) omitReason = "credential";
    else if (unique) omitReason = "unique";

    const target = targets.get(field.name);
    const needsValue = field.isRequired && !field.hasDefault && !generated;
    const alwaysGenerated = omitReason === "generated" || omitReason === "audit" || (omitReason === "primary-key" && !needsValue);
    columns.set(key, {
      key,
      copy: omitReason === undefined,
      editable: !alwaysGenerated,
      ...(omitReason ? { omitReason } : {}),
      needsValue,
      nullable: !field.isRequired,
      unique: unique || (field.isId && !compositeKeyColumns.has(field.name)),
      ...(target !== undefined || isSqlForeignKey(field) ? { reference: { ...(target ?? {}), exclusive: unique } } : {}),
    });
  }

  return { model: model.name, columns: [...columns.values()], compositeUniques };
}

/** How many copies one duplication may create. */
export const MIN_COPIES = 1;
export const MAX_COPIES = 100;

/** Parses the Copies input: a whole number from MIN_COPIES to MAX_COPIES. */
export function parseCopies(raw: unknown): { ok: true; value: number } | { ok: false; error: string } {
  const value = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (!Number.isInteger(value) || value < MIN_COPIES || value > MAX_COPIES) {
    return { ok: false, error: "Copies must be a whole number from " + MIN_COPIES + " to " + MAX_COPIES };
  }
  return { ok: true, value };
}

/** No value at all. An empty string is a value: the database stores it, and it can collide in a
 *  unique constraint, while NULLs never do. */
function isAbsent(value: unknown): boolean {
  return value === undefined || value === null;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (isAbsent(a) || isAbsent(b)) return false;
  const text = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
  return text(a) === text(b);
}

/**
 * The values a copy starts from, keyed like the create form: the source's value for every copied
 * column, including an explicit NULL or empty string, so the database doesn't replace it with the
 * column's default. Direct duplication sends exactly this; Edit before opens the create form with
 * it. Omitted columns are left to the create flow (defaults, generators) or the user.
 */
export function buildDuplicatePrefill(plan: DuplicationPlan, source: Record<string, unknown>): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const column of plan.columns) {
    if (column.copy && source[column.key] !== undefined) values[column.key] = source[column.key];
  }
  return values;
}

/** Keeps only the columns Edit before may set, so a request can't reach anything else and never
 *  replaces a value the create flow generates. Explicit NULL and empty strings are kept: they are
 *  values to store, not a request for the default. */
export function pickDuplicateColumns(plan: DuplicationPlan, values: Record<string, unknown>): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const column of plan.columns) {
    if (!column.editable) continue;
    if (Object.prototype.hasOwnProperty.call(values, column.key) && values[column.key] !== undefined) {
      picked[column.key] = values[column.key];
    }
  }
  return picked;
}

/**
 * Edit before's submitted values, with the blanks made explicit. The create form leaves a blank
 * optional field out, so the database fills in its default; in a copy a blank ordinary field
 * means empty. Each copied nullable column the form left out gets the source's empty string if
 * that is what the source holds, and NULL otherwise.
 */
export function withExplicitBlanks(
  plan: DuplicationPlan,
  values: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...values };
  for (const column of plan.columns) {
    if (!column.copy || !column.nullable || out[column.key] !== undefined) continue;
    out[column.key] = source[column.key] === "" ? "" : null;
  }
  return out;
}

/**
 * Something that stops a batch from being created as it stands:
 * - "missing": a required column has no value, and nothing generates one.
 * - "composite": every column of a multi-column unique constraint repeats the source's values.
 * - "repeat": several copies would share a manually assigned unique value.
 */
export interface DuplicationIssue {
  kind: "missing" | "composite" | "repeat";
  columns: string[];
  message: string;
}

const OMIT_EXPLANATIONS: Record<DuplicationOmitReason, string> = {
  "primary-key": "the primary key isn't copied",
  generated: "generated values aren't copied",
  audit: "audit fields aren't copied",
  credential: "credentials aren't copied",
  unique: "unique values aren't copied",
};

/**
 * Validates the values every copy of a batch will be created with. The same rules apply to direct
 * duplication (values = the prefill) and Edit before (values = the submitted form): required
 * values must be present, a multi-column unique constraint can't repeat the source, and more than
 * one copy can't share a manually assigned unique value. Values the create flow generates differ
 * per copy, so leaving a unique column empty never blocks a batch.
 */
export function duplicationIssues(
  plan: DuplicationPlan,
  values: Record<string, unknown>,
  copies: number,
  source?: Record<string, unknown>,
): DuplicationIssue[] {
  const issues: DuplicationIssue[] = [];

  for (const column of plan.columns) {
    if (!column.needsValue || !isAbsent(values[column.key])) continue;
    issues.push({
      kind: "missing",
      columns: [column.key],
      message: column.key + " is required" + (column.omitReason ? " (" + OMIT_EXPLANATIONS[column.omitReason] + ")" : ""),
    });
  }

  for (const group of plan.compositeUniques) {
    // NULLs never collide in a unique constraint, so a group with an empty value is safe.
    if (!source || !group.every((key) => sameValue(values[key], source[key]))) continue;
    issues.push({
      kind: "composite",
      columns: group,
      message: group.join(" + ") + " must be unique together: change one of them",
    });
  }

  if (copies > 1) {
    for (const column of plan.columns) {
      if (!column.unique || isAbsent(values[column.key])) continue;
      issues.push({
        kind: "repeat",
        columns: [column.key],
        message: column.key + " is unique, so " + copies + " copies can't share one value: reduce Copies to 1",
      });
    }
    for (const group of plan.compositeUniques) {
      if (group.some((key) => isAbsent(values[key]))) continue;
      issues.push({
        kind: "repeat",
        columns: group,
        message: group.join(" + ") + " must be unique together, so " + copies + " copies can't share them: reduce Copies to 1",
      });
    }
  }

  return issues;
}

/** The issues that stop direct duplication of 'source' (the ✓ action); Edit before can fix them. */
export function directDuplicationIssues(plan: DuplicationPlan, source: Record<string, unknown>, copies: number): DuplicationIssue[] {
  return duplicationIssues(plan, buildDuplicatePrefill(plan, source), copies, source);
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = canonical((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

/**
 * A short fingerprint of a record's values, to tell whether the source changed between opening
 * duplication and confirming it. Computed from the record's JSON form (dates as ISO strings,
 * decimals as strings, bigints as strings), so the row the browser received and the row the
 * server reads again give the same fingerprint when nothing changed.
 */
export function recordVersion(row: Record<string, unknown>): string {
  const json = JSON.stringify(row, (_key, value) => (typeof value === "bigint" ? value.toString() : value));
  const text = JSON.stringify(canonical(JSON.parse(json)));
  // cyrb53: a fast 53-bit string hash; collisions are irrelevant at this scale.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
`;

export default writeDuplication;
