import { code, imp } from "ts-poet";

const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const modelFieldMappings = imp("modelFieldMappings@@/lib/crud/field-mappings");
const FileFieldMapping = imp("t:FileFieldMapping@@/lib/crud/field-mappings");
const FieldIssue = imp("t:FieldIssue@@/lib/crud/field-values");
const readFileReferences = imp("readFileReferences@@/lib/crud/field-values");
const isExternalUrl = imp("isExternalUrl@@/lib/crud/field-values");
const externalUrlProblem = imp("externalUrlProblem@@/lib/crud/field-values");
const storagePathProblem = imp("storagePathProblem@@/lib/crud/field-values");
const acceptsMimeType = imp("acceptsMimeType@@/lib/crud/field-values");
const normalizeHexColor = imp("normalizeHexColor@@/lib/crud/field-values");
const sizeOverLimit = imp("sizeOverLimit@@/lib/crud/field-values");

// How the project's database client takes a multiple field's JSON array: Prisma maps a JS array to
// its Json type, while Kysely passes values to the driver as they are (node-postgres would turn an
// array into a PostgreSQL array literal), so a pure-SQL panel writes the JSON text itself.
export type JsonListEncoding = "native" | "text";

/**
 * lib/crud/field-writes.ts: the server's check of mapped field values (FIELDS.config.mappings) on
 * every record create and update, REST and tRPC alike, and on every Data Import row (in its preview
 * and its confirmation), before anything is written. A file
 * reference that is new or changed must exist in storage and meet the field's type and size limits;
 * one the record already holds is kept as it is, even if its file is gone, so editing other fields
 * never fails on it. Nothing here writes to or deletes from storage.
 */
export const writeFieldWrites = (jsonLists: JsonListEncoding) => code`
/** Why a record write was refused: the mapped values' problems, field by field. */
export class FieldValidationError extends Error {
  /** 503 when storage couldn't be reached to check a reference; otherwise 422. */
  readonly status: 422 | 503;
  constructor(readonly fieldIssues: ${FieldIssue}[], storageUnavailable = false) {
    super(fieldIssues.map((issue) => \`\${issue.field}\${issue.index === undefined ? "" : \` (item \${issue.index + 1})\`}: \${issue.message}\`).join("; "));
    this.name = "FieldValidationError";
    this.status = storageUnavailable ? 503 : 422;
  }
}

/** A create, or an update with a way to read the record as it is now (read only when needed). */
export type MappedFieldWrite = { action: "create" } | { action: "update"; readCurrent: () => Promise<Record<string, unknown> | null | undefined> };

const ENCODE_JSON_LISTS = ${jsonLists === "text"};

function schemaField(model: string, field: string): PrismaSchema.PrismaField | undefined {
  return ${parsedSchema}.models.find((candidate) => candidate.name === model)?.fields.find((candidate) => candidate.name === field);
}

type ReferenceCheck = { field: string; index?: number; reference: string; mapping: ${FileFieldMapping} };

/**
 * Stored file metadata by reference, shared by the checks of one validation (a Data Import file
 * may name the same file on many rows), so each file's metadata is read once. A failed read is
 * kept too: storage was unreachable for that validation.
 */
export type FileInfoLookups = Map<string, Promise<Storage.StoredFileInfo | null>>;

function readFileInfo(reference: string, lookups: FileInfoLookups): Promise<Storage.StoredFileInfo | null> {
  let info = lookups.get(reference);
  if (!info) {
    // Loaded only when a reference has to be checked, so record writes without one never load the
    // storage provider's SDK.
    info = import("@/lib/storage").then(({ getObjectStorage }) => getObjectStorage().fileInfo(reference));
    lookups.set(reference, info);
  }
  return info;
}

/** Checks one new or changed reference: an allowed external URL, or a stored file within limits. */
async function checkReference({ reference, mapping }: ReferenceCheck, lookups: FileInfoLookups): Promise<{ message: string; unavailable?: boolean } | null> {
  if (${isExternalUrl}(reference)) {
    if (!mapping.allowExternalUrls) return { message: "External URLs aren't allowed in this field; pick a file from Drive" };
    const problem = ${externalUrlProblem}(reference);
    return problem ? { message: \`The URL \${problem}\` } : null;
  }
  const problem = ${storagePathProblem}(reference);
  if (problem) return { message: \`"\${reference}" \${problem}\` };

  if (reference === "acaraje" || reference === "acaraje/presets" || reference.startsWith("acaraje/presets/")) {
    return { message: \`"\${reference}" is not available through Drive\` };
  }
  let info: Storage.StoredFileInfo | null;
  try {
    info = await readFileInfo(reference, lookups);
  } catch {
    return { message: \`Storage couldn't be reached to check "\${reference}". Try again.\`, unavailable: true };
  }
  if (!info) return { message: \`"\${reference}" was not found in storage\` };
  if (!${acceptsMimeType}(mapping.acceptedMimeTypes, info.contentType)) {
    return { message: \`"\${reference}" is \${info.contentType}; this field accepts \${mapping.acceptedMimeTypes!.join(", ")}\` };
  }
  if (mapping.maxSizeBytes !== null && info.size > mapping.maxSizeBytes) {
    const [size, limit] = ${sizeOverLimit}(info.size, mapping.maxSizeBytes);
    return { message: \`"\${reference}" is \${size}, more than the \${limit} this field accepts\` };
  }
  return null;
}

/** What checkMappedFields found: the normalized values of the mapped fields \`input\` sets, and every problem. */
export interface MappedFieldCheck {
  /** A color in its normalized format, a single reference or null, a multiple field's ordered list. */
  values: Record<string, unknown>;
  issues: ${FieldIssue}[];
  /** Whether a reference couldn't be checked because storage was unreachable. */
  storageUnavailable: boolean;
}

/**
 * Checks the model's mapped fields that \`input\` sets, the way every write of a record must: record
 * saves (prepareMappedFields) and Data Import validation (lib/import/validate.ts) alike. A multiple
 * field's list is returned as an array, for the caller to hand to its database client. Pass
 * \`lookups\` to share stored file metadata across the checks of several records.
 */
export async function checkMappedFields(
  model: string,
  input: Record<string, unknown>,
  write: MappedFieldWrite,
  lookups: FileInfoLookups = new Map(),
): Promise<MappedFieldCheck> {
  const mappings = Object.entries(${modelFieldMappings}(model));
  if (mappings.length === 0) return { values: {}, issues: [], storageUnavailable: false };

  const issues: ${FieldIssue}[] = [];
  const values: Record<string, unknown> = {};
  const checks: ReferenceCheck[] = [];

  // What the record holds now, read once and only when a mapped field is being changed.
  let current: Record<string, unknown> | null | undefined;
  const currentValue = async (field: string): Promise<unknown> => {
    if (write.action === "create") return undefined;
    if (current === undefined) current = (await write.readCurrent()) ?? null;
    return current?.[field];
  };

  for (const [field, mapping] of mappings) {
    const column = schemaField(model, field);
    const nullable = !column?.isRequired;
    const mustHaveValue = !!column?.isRequired && !column.hasDefault;

    if (!Object.prototype.hasOwnProperty.call(input, field)) {
      if (write.action === "create" && mustHaveValue) issues.push({ field, message: "is required" });
      continue;
    }
    const value = input[field];

    if (mapping.kind === "color") {
      if (value === null || value === "") {
        if (!nullable) issues.push({ field, message: "is required" });
        else values[field] = null;
        continue;
      }
      const color = typeof value === "string" ? ${normalizeHexColor}(value) : null;
      if (color === null) issues.push({ field, message: "must be a color written as #RRGGBB" });
      else values[field] = color;
      continue;
    }

    if (!mapping.multiple) {
      if (value === null || value === "") {
        if (!nullable) issues.push({ field, message: "is required" });
        else values[field] = null;
        continue;
      }
      if (typeof value !== "string") {
        issues.push({ field, message: "must be a file path or URL" });
        continue;
      }
      // A reference the record already holds is kept as it is, whatever its file's state.
      const before = await currentValue(field);
      if (before !== value) checks.push({ field, reference: value, mapping });
      values[field] = value;
      continue;
    }

    const list = value === null ? [] : value;
    if (!Array.isArray(list) || list.some((item) => typeof item !== "string" || item === "")) {
      issues.push({ field, message: "must be a list of file paths or URLs" });
      continue;
    }
    const references = list as string[];
    if (references.length === 0 && mustHaveValue) {
      issues.push({ field, message: "needs at least one file" });
      continue;
    }
    if (mapping.maxItems !== null && references.length > mapping.maxItems) {
      issues.push({ field, message: \`holds at most \${mapping.maxItems} file\${mapping.maxItems === 1 ? "" : "s"}; remove \${references.length - mapping.maxItems}\` });
      continue;
    }
    const kept = new Set(${readFileReferences}(await currentValue(field), true));
    const seen = new Set<string>();
    references.forEach((reference, index) => {
      if (seen.has(reference)) issues.push({ field, index, message: \`"\${reference}" is listed more than once\` });
      seen.add(reference);
      if (!kept.has(reference)) checks.push({ field, index, reference, mapping });
    });
    values[field] = references;
  }

  let storageUnavailable = false;
  const results = await Promise.all(checks.map(async (check) => ({ check, problem: await checkReference(check, lookups) })));
  for (const { check, problem } of results) {
    if (!problem) continue;
    storageUnavailable ||= !!problem.unavailable;
    issues.push({ field: check.field, ...(check.index === undefined ? {} : { index: check.index }), message: problem.message });
  }
  return { values, issues, storageUnavailable };
}

/**
 * The values to write for the model's mapped fields that \`input\` sets, validated (see
 * checkMappedFields) and in the form the database client takes. Merge them over the rest of the
 * record's values (they may be null or empty, which clears the field). Throws FieldValidationError
 * listing every problem.
 */
export async function prepareMappedFields(model: string, input: Record<string, unknown>, write: MappedFieldWrite): Promise<Record<string, unknown>> {
  const { values, issues, storageUnavailable } = await checkMappedFields(model, input, write);
  if (issues.length) throw new FieldValidationError(issues, storageUnavailable);
  if (!ENCODE_JSON_LISTS) return values;
  return Object.fromEntries(Object.entries(values).map(([field, value]) => [field, Array.isArray(value) ? JSON.stringify(value) : value]));
}
`;

export default writeFieldWrites;
