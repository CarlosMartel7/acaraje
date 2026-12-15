import { code, imp } from "ts-poet";

const ImportSchema = imp("t:ImportSchema@@/lib/import/metadata");
const ImportField = imp("t:ImportField@@/lib/import/metadata");
const ImportValueKind = imp("t:ImportValueKind@@/lib/import/metadata");
const ParsedImport = imp("t:ParsedImport@@/lib/import/parse");
const ImportRow = imp("t:ImportRow@@/lib/import/parse");
const ImportMapping = imp("t:ImportMapping@@/lib/import/mapping");
const ImportReader = imp("t:ImportReader@@/lib/import/store");
const readValue = imp("readValue@@/lib/import/values");
const valueKey = imp("valueKey@@/lib/import/values");
const checkMappedFields = imp("checkMappedFields@@/lib/crud/field-writes");
const FileInfoLookups = imp("t:FileInfoLookups@@/lib/crud/field-writes");
const modelFieldMappings = imp("modelFieldMappings@@/lib/crud/field-mappings");

// Written to lib/import/validate.ts: decides which rows an import would create and why every other
// row is rejected. It only reads existing records (through an ImportReader), so the preview and
// the confirmation run the same checks and the preview writes nothing.
const writeImportValidate = () => code`
/** One reason a row can't be imported. */
export interface RowIssue {
  /** The destination column concerned, when there is one. */
  field?: string;
  /** The file column the value came from, when there is one. */
  column?: string;
  message: string;
}

export interface RejectedRow {
  /** The row's number in the file (see ImportRow.number). */
  number: number;
  issues: RowIssue[];
}

/** A row that passed every check, with the values its record would be created with. */
export interface ValidRow {
  number: number;
  /** Destination column -> value. A column left out takes its default. */
  data: Record<string, unknown>;
}

export interface ImportValidation {
  rowCount: number;
  valid: ValidRow[];
  rejected: RejectedRow[];
  /** Required columns (no default, not nullable) that no file column is mapped to. */
  missingRequired: string[];
}

interface PendingLookup {
  row: number;
  field: ${ImportField};
  column: string;
  /** The related model's column the value is matched on: a lookup column, or the key itself. */
  via: string;
  kind: ${ImportValueKind};
  value: unknown;
}

/**
 * Validates every row of a parsed file against the model, with the given mappings:
 * - each mapped value is read by its column's kind (see lib/import/values.ts); a blank CSV cell or
 *   an absent JSON key leaves the column out so its default applies, and explicit JSON null is
 *   only accepted for a nullable column;
 * - a required column without a default needs a value;
 * - a foreign key must point to an existing record, given directly or looked up by one of the
 *   related model's unique columns;
 * - for every unique constraint, all rows sharing a value within the file are rejected, and so is
 *   a row whose value an existing record already has;
 * - a mapped field (FIELDS.config.mappings) passes the checks every record save runs (see
 *   lib/crud/field-writes.ts): a valid color, stored as normalized, and file references that
 *   exist in storage within the field's limits.
 */
export async function validateImport(input: {
  file: ${ParsedImport};
  mappings: ${ImportMapping}[];
  model: string;
  schema: ${ImportSchema};
  reader: ${ImportReader};
}): Promise<ImportValidation> {
  const { file, mappings, model, schema, reader } = input;
  const config = schema.models[model];
  const fromCsv = file.format === "csv";
  const rowsWord = file.rowLabel.toLowerCase() + "s";
  const fieldsByName = new Map(config.fields.map((f) => [f.name, f]));
  const mapped = mappings.filter((m) => m.target !== null) as { column: string; target: { field: string; via?: string } }[];
  const mappedFields = new Set(mapped.map((m) => m.target.field));

  const missingRequired = config.fields.filter((f) => f.required && !mappedFields.has(f.name)).map((f) => f.name);

  const data = new Map<number, Record<string, unknown>>();
  const issues = new Map<number, RowIssue[]>();
  const addIssue = (row: number, issue: RowIssue) => issues.set(row, [...(issues.get(row) ?? []), issue]);
  const pending: PendingLookup[] = [];

  for (const row of file.rows) {
    const values: Record<string, unknown> = {};
    data.set(row.number, values);
    const awaiting = new Set<string>();

    for (const { column, target } of mapped) {
      const field = fieldsByName.get(target.field)!;
      if (!Object.prototype.hasOwnProperty.call(row.values, column)) continue;

      if (target.via !== undefined) {
        // The value names the related record by one of its unique columns.
        const lookupField = schema.models[field.relation!.target]?.fields.find((f) => f.name === target.via);
        const kind = lookupField?.kind ?? "string";
        const raw = exactValue(row, column, kind);
        const read = ${readValue}(raw, { ...field, kind, enumValues: lookupField?.enumValues }, fromCsv);
        if ("error" in read) addIssue(row.number, { field: field.name, column, message: read.error });
        else if (read.omit) continue;
        else if (read.value === null) values[field.name] = null;
        else {
          pending.push({ row: row.number, field, column, via: target.via, kind, value: read.value });
          awaiting.add(field.name);
        }
        continue;
      }

      const read = ${readValue}(exactValue(row, column, field.kind), field, fromCsv);
      if ("error" in read) {
        addIssue(row.number, { field: field.name, column, message: read.error });
      } else if (!read.omit) {
        values[field.name] = read.value;
        if (field.relation && read.value !== null) {
          pending.push({ row: row.number, field, column, via: field.relation.targetField, kind: field.kind, value: read.value });
        }
      }
    }

    for (const field of config.fields) {
      if (!field.required || Object.prototype.hasOwnProperty.call(values, field.name) || awaiting.has(field.name)) continue;
      if ((issues.get(row.number) ?? []).some((i) => i.field === field.name)) continue;
      addIssue(row.number, {
        field: field.name,
        message: mappedFields.has(field.name)
          ? \`\${field.label} needs a value\`
          : \`\${field.label} needs a value, and no file column is mapped to it\`,
      });
    }
  }

  await checkMappedValues(model, config.fields, mapped, file.rows.map((r) => r.number), data, issues, addIssue);
  await resolveRelations(pending, schema, reader, data, addIssue);

  for (const set of config.uniqueSets) {
    await checkUnique(set, model, file.rows.map((r) => r.number), fieldsByName, data, rowsWord, reader, addIssue);
  }

  const valid: ValidRow[] = [];
  const rejected: RejectedRow[] = [];
  for (const row of file.rows) {
    const rowIssues = issues.get(row.number);
    if (rowIssues) rejected.push({ number: row.number, issues: rowIssues });
    else valid.push({ number: row.number, data: data.get(row.number)! });
  }
  return { rowCount: file.rows.length, valid, rejected, missingRequired };
}

/** How many rows' mapped values are checked at once; each may read storage for its file references. */
const MAPPED_ROWS_AT_ONCE = 20;

/**
 * Runs each row's mapped field values through checkMappedFields, as the create of its record, and
 * keeps the normalized values. A field that already has an issue in the row isn't checked again.
 * A multiple field kept in a text column (SQLite TEXT) is read as a JSON list from the file and
 * written back as JSON text, its column's format.
 */
async function checkMappedValues(
  model: string,
  fields: ${ImportField}[],
  mapped: { column: string; target: { field: string } }[],
  rowNumbers: number[],
  data: Map<number, Record<string, unknown>>,
  issues: Map<number, RowIssue[]>,
  addIssue: (row: number, issue: RowIssue) => void,
): Promise<void> {
  const mappings = ${modelFieldMappings}(model);
  const mappedFields = Object.keys(mappings);
  if (mappedFields.length === 0) return;
  const kinds = new Map(fields.map((f) => [f.name, f.kind]));
  const columnOf = new Map(mapped.map((m) => [m.target.field, m.column]));
  const textList = (field: string) => {
    const mapping = mappings[field];
    return mapping.kind === "file" && mapping.multiple && kinds.get(field) !== "json";
  };
  const lookups: ${FileInfoLookups} = new Map();

  const checkRow = async (number: number) => {
    const values = data.get(number)!;
    const flagged = new Set((issues.get(number) ?? []).map((issue) => issue.field));
    const input: Record<string, unknown> = {};
    for (const field of mappedFields) {
      if (!Object.prototype.hasOwnProperty.call(values, field) || flagged.has(field)) continue;
      const value = values[field];
      if (textList(field) && typeof value === "string") {
        try {
          input[field] = JSON.parse(value);
        } catch {
          addIssue(number, { field, column: columnOf.get(field), message: "must be a JSON list of file paths or URLs" });
        }
      } else {
        input[field] = value;
      }
    }
    if (Object.keys(input).length === 0) return;

    const result = await ${checkMappedFields}(model, input, { action: "create" }, lookups);
    for (const issue of result.issues) {
      if (flagged.has(issue.field) || !Object.prototype.hasOwnProperty.call(input, issue.field)) continue;
      const item = issue.index === undefined ? "" : \`Item \${issue.index + 1}: \`;
      addIssue(number, { field: issue.field, column: columnOf.get(issue.field), message: item + issue.message });
    }
    for (const [field, value] of Object.entries(result.values)) {
      values[field] = textList(field) && Array.isArray(value) ? JSON.stringify(value) : value;
    }
  };

  for (let i = 0; i < rowNumbers.length; i += MAPPED_ROWS_AT_ONCE) {
    await Promise.all(rowNumbers.slice(i, i + MAPPED_ROWS_AT_ONCE).map(checkRow));
  }
}

/**
 * A row's value for a column of a kind. A JSON number that lost digits as a JavaScript number is
 * given as the file's exact text to the kinds that keep every digit: Decimal always, BigInt
 * beyond the safe integers. Everything else gets the value as parsed.
 */
function exactValue(row: ${ImportRow}, column: string, kind: ${ImportValueKind}): unknown {
  const value = row.values[column];
  const text = row.numberText?.[column];
  if (text === undefined || typeof value !== "number") return value;
  if (kind === "decimal" || (kind === "bigint" && !Number.isSafeInteger(value))) return text;
  return value;
}

/** A database value as validation stores it: 64-bit integers as text, like the file's own. */
function plain(value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

async function resolveRelations(
  pending: PendingLookup[],
  schema: ${ImportSchema},
  reader: ${ImportReader},
  data: Map<number, Record<string, unknown>>,
  addIssue: (row: number, issue: RowIssue) => void,
): Promise<void> {
  const groups = new Map<string, PendingLookup[]>();
  for (const lookup of pending) {
    const key = \`\${lookup.field.name}\\u0000\${lookup.via}\`;
    groups.set(key, [...(groups.get(key) ?? []), lookup]);
  }

  for (const lookups of groups.values()) {
    const { field, via, kind } = lookups[0];
    const relation = field.relation!;
    const distinct = new Map(lookups.map((l) => [${valueKey}(kind, l.value), l.value]));
    const found = await reader.findRecords(
      relation.target,
      [{ name: via, kind }],
      [...distinct.values()].map((v) => [v]),
      [via, relation.targetField],
    );

    const byKey = new Map<string, unknown>();
    // A case-insensitive collation (MySQL's default) can match "Ada@x.io" for "ada@x.io".
    const byFoldedKey = new Map<string, unknown[]>();
    for (const record of found) {
      const key = ${valueKey}(kind, record[via]);
      byKey.set(key, plain(record[relation.targetField]));
      const folded = key.toLowerCase();
      byFoldedKey.set(folded, [...(byFoldedKey.get(folded) ?? []), plain(record[relation.targetField])]);
    }

    for (const lookup of lookups) {
      const key = ${valueKey}(kind, lookup.value);
      const folded = byFoldedKey.get(key.toLowerCase());
      const resolved = byKey.has(key) ? byKey.get(key) : folded && folded.length === 1 ? folded[0] : undefined;
      if (resolved === undefined) {
        addIssue(lookup.row, {
          field: field.name,
          column: lookup.column,
          message: \`No \${relation.target} has \${via} "\${String(lookup.value)}"\`,
        });
      } else {
        data.get(lookup.row)![field.name] = resolved;
      }
    }
  }
}

/** How many of the other rows sharing a value a rejection names; the rest are counted. */
const MAX_OTHER_ROWS = 3;

/**
 * The other rows sharing a value with \`row\`: "3, 4", or "3, 4, 5 and 1,996 more". Bounded, so a
 * file of many duplicates gets short messages instead of one listing every row per row.
 */
function otherRows(rows: number[], row: number): string {
  const named = rows.slice(0, MAX_OTHER_ROWS + 1).filter((r) => r !== row).slice(0, MAX_OTHER_ROWS);
  const more = rows.length - 1 - named.length;
  return more > 0 ? \`\${named.join(", ")} and \${more.toLocaleString("en-US")} more\` : named.join(", ");
}

async function checkUnique(
  set: string[],
  model: string,
  rowNumbers: number[],
  fieldsByName: Map<string, ${ImportField}>,
  data: Map<number, Record<string, unknown>>,
  rowsWord: string,
  reader: ${ImportReader},
  addIssue: (row: number, issue: RowIssue) => void,
): Promise<void> {
  const fields = set.map((name) => fieldsByName.get(name)!);
  const label = fields.map((f) => f.label).join(" + ");
  const field = set.join(", ");
  const shown = (values: unknown[]) => values.map((v) => String(v)).join(" + ");

  // Rows holding a value for every column of the constraint. A left-out column takes a default the
  // file can't see, and null never conflicts, so those rows aren't compared.
  const byKey = new Map<string, { rows: number[]; values: unknown[] }>();
  for (const number of rowNumbers) {
    const values = set.map((name) => data.get(number)![name]);
    if (values.some((v) => v === undefined || v === null)) continue;
    const key = values.map((v, i) => ${valueKey}(fields[i].kind, v)).join("\\u0001");
    const entry = byKey.get(key) ?? { rows: [], values };
    entry.rows.push(number);
    byKey.set(key, entry);
  }

  for (const { rows, values } of byKey.values()) {
    if (rows.length < 2) continue;
    for (const row of rows) {
      addIssue(row, { field, message: \`\${label} "\${shown(values)}" is also in \${rowsWord} \${otherRows(rows, row)} of this file\` });
    }
  }

  if (byKey.size === 0) return;
  const existing = await reader.findRecords(
    model,
    fields.map((f) => ({ name: f.name, kind: f.kind })),
    [...byKey.values()].map((entry) => entry.values),
    set,
  );
  const reported = new Set<unknown>();
  for (const record of existing) {
    const key = set.map((name, i) => ${valueKey}(fields[i].kind, record[name])).join("\\u0001");
    // A case-insensitive collation can return "Ada@x.io" for "ada@x.io".
    const entry = byKey.get(key) ?? [...byKey.entries()].find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1];
    if (!entry || reported.has(entry)) continue;
    reported.add(entry);
    for (const row of entry.rows) {
      addIssue(row, { field, message: \`\${label} "\${shown(entry.values)}" already exists\` });
    }
  }
}
`;

export default writeImportValidate;
