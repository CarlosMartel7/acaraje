import { code, imp } from "ts-poet";

const ModelImportConfig = imp("t:ModelImportConfig@@/lib/import/metadata");

// Written to lib/import/mapping.ts: which file column feeds which destination column. Pure, so the
// preview route, the import dialog and the tests share it.
const writeImportMapping = () => code`
/**
 * Where a file column's values go: a writable column, or for a foreign key optionally \`via\` one
 * of the related model's unique columns (the value names the related record, e.g. by email, and
 * is resolved to its key).
 */
export interface ImportMappingTarget {
  field: string;
  via?: string;
}

/** One file column and where its values go; null target means the column is ignored. */
export interface ImportMapping {
  column: string;
  target: ImportMappingTarget | null;
}

/** A suggested mapping, with a note when the column was left unmapped for a reason. */
export interface ImportSuggestion extends ImportMapping {
  note?: string;
}

/** How names are compared: case, spaces and punctuation don't matter ("Created at" = "created_at"). */
export function matchKey(name: string): string {
  return name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The relation a foreign key column stands for: "sellerId" / "seller_id" -> "seller". */
function relationBase(field: string): string {
  return field.replace(/_?id$/i, "") || field;
}

/** "sellerId via email" -> "Seller id (by email)": how a target is shown. */
export function describeTarget(target: ImportMappingTarget, config: ${ModelImportConfig}): string {
  const field = config.fields.find((f) => f.name === target.field);
  const label = field?.label ?? target.field;
  return target.via ? \`\${label} (by \${target.via})\` : label;
}

const sameTarget = (a: ImportMappingTarget, b: ImportMappingTarget) => a.field === b.field && a.via === b.via;

/**
 * Suggests a target for each file column. A column is mapped only when its name or label matches
 * exactly one writable column (or one foreign key's lookup, like "seller email" for sellerId by
 * email), and no other column matches that same target. Columns matching the generated primary
 * key or another column the import can't write are left unmapped with that reason.
 */
export function suggestMappings(columns: string[], config: ${ModelImportConfig}): ImportSuggestion[] {
  const candidates = new Map<string, ImportMappingTarget[]>();
  const add = (name: string, target: ImportMappingTarget) => {
    const key = matchKey(name);
    if (!key) return;
    const list = candidates.get(key) ?? [];
    if (!list.some((t) => sameTarget(t, target))) list.push(target);
    candidates.set(key, list);
  };
  for (const field of config.fields) {
    add(field.name, { field: field.name });
    add(field.label, { field: field.name });
    for (const via of field.relation?.lookupFields ?? []) {
      add(\`\${relationBase(field.name)} \${via}\`, { field: field.name, via });
    }
  }
  const skipped = new Map<string, string>();
  for (const column of config.skipped) {
    skipped.set(matchKey(column.name), column.reason);
    skipped.set(matchKey(column.label), column.reason);
  }

  const suggestions: ImportSuggestion[] = columns.map((column) => {
    const matches = candidates.get(matchKey(column)) ?? [];
    if (matches.length === 1) return { column, target: matches[0] };
    if (matches.length > 1) {
      return { column, target: null, note: \`Matches more than one column: \${matches.map((t) => describeTarget(t, config)).join(", ")}\` };
    }
    const reason = skipped.get(matchKey(column));
    return reason ? { column, target: null, note: reason } : { column, target: null };
  });

  // Two file columns for one destination column: neither is a safe guess.
  return suggestions.map((suggestion) => {
    const target = suggestion.target;
    if (!target) return suggestion;
    const rivals = suggestions.filter((other) => other.target && other.target.field === target.field);
    if (rivals.length === 1) return suggestion;
    return {
      column: suggestion.column,
      target: null,
      note: \`Several columns match \${describeTarget({ field: target.field }, config)}: \${rivals.map((r) => r.column).join(", ")}\`,
    };
  });
}

export type MappingCheck = { ok: true; mappings: ImportMapping[] } | { ok: false; error: string };

/**
 * Checks mappings sent by the import dialog against the file's columns and the model, and returns
 * them for every file column in file order (a column not listed is ignored). Refuses unknown
 * columns, columns listed twice, targets the import can't write, unknown lookups, and two columns
 * writing the same destination column.
 */
export function checkMappings(input: unknown, columns: string[], config: ${ModelImportConfig}): MappingCheck {
  if (!Array.isArray(input)) return { ok: false, error: "Mappings must be a list of { column, target } entries." };

  const byColumn = new Map<string, ImportMappingTarget | null>();
  const usedFields = new Map<string, string>();
  for (const entry of input) {
    if (entry === null || typeof entry !== "object" || typeof (entry as any).column !== "string") {
      return { ok: false, error: "Each mapping needs the name of a file column." };
    }
    const column: string = (entry as any).column;
    if (!columns.includes(column)) return { ok: false, error: \`The file has no column "\${column}".\` };
    if (byColumn.has(column)) return { ok: false, error: \`The column "\${column}" is mapped more than once.\` };

    const rawTarget = (entry as any).target;
    if (rawTarget === null || rawTarget === undefined) {
      byColumn.set(column, null);
      continue;
    }
    if (typeof rawTarget !== "object" || typeof rawTarget.field !== "string" || (rawTarget.via !== undefined && typeof rawTarget.via !== "string")) {
      return { ok: false, error: \`The mapping of "\${column}" is not valid.\` };
    }

    const field = config.fields.find((f) => f.name === rawTarget.field);
    if (!field) {
      const skippedColumn = config.skipped.find((s) => s.name === rawTarget.field);
      return {
        ok: false,
        error: skippedColumn
          ? \`"\${column}" can't be imported into \${skippedColumn.name}: \${skippedColumn.reason}.\`
          : \`"\${column}" is mapped to \${rawTarget.field}, which isn't a column the import can write.\`,
      };
    }
    if (rawTarget.via !== undefined && !(field.relation?.lookupFields ?? []).includes(rawTarget.via)) {
      return { ok: false, error: \`\${field.name} can't be looked up by \${rawTarget.via}.\` };
    }
    const earlier = usedFields.get(field.name);
    if (earlier !== undefined) {
      return { ok: false, error: \`"\${earlier}" and "\${column}" are both mapped to \${field.label}. Map only one of them.\` };
    }
    usedFields.set(field.name, column);
    byColumn.set(column, rawTarget.via !== undefined ? { field: field.name, via: rawTarget.via } : { field: field.name });
  }

  return { ok: true, mappings: columns.map((column) => ({ column, target: byColumn.get(column) ?? null })) };
}
`;

export default writeImportMapping;
