// Reconciles what the project schema declares with what one catalog read found installed. Objects
// are matched only when their identity can be established (a table by name, a column by name, a
// key or foreign key by its ordered columns, a CHECK or index by name, or by content when unnamed);
// anything else is labelled as found in one source, never assumed to conflict. Only details both
// sources describe in the same vocabulary are compared: a Prisma type or Prisma-side default
// (`String`, `uuid()`) is never compared with a database type or default.

type Table = SchemaMetadata.Table;
type Compared<T> = SchemaMetadata.Compared<T>;

export type DeclaredTable = { model: string; table: Table };

export type ReconcileOptions = {
  /** Whether declared types and defaults are SQL (schema.sql) and so comparable with the catalog. */
  sqlDeclarations: boolean;
  dialect: SchemaMetadata.Dialect | null;
  /**
   * Installed tables that belong to something other than the panel's models (Better Auth's tables,
   * the Data Import ledger, migration bookkeeping): left out instead of listed as database-only.
   */
  hiddenTables?: string[];
};

// --- Normalization --------------------------------------------------------------------------------

// Strips what carries no meaning across sources: case and quotes of identifiers, whitespace,
// redundant parentheses and type casts the database adds when it stores an expression.
export function normalizeExpression(expression: string | null): string | null {
  if (expression === null) return null;
  let value = expression
    .replace(/::\s*"?[a-z_][a-z0-9_ ]*"?(\s*\(\s*\d+(\s*,\s*\d+)?\s*\))?(\[\])?/gi, "")
    .replace(/["`[\]]/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
  // (0) -> 0, ((a)) -> (a)
  value = value.replace(/\((-?[0-9.]+|'[^']*')\)/g, "$1");
  while (value.startsWith("(") && value.endsWith(")") && balanced(value.slice(1, -1))) value = value.slice(1, -1);
  return value;
}

function balanced(value: string): boolean {
  let depth = 0;
  for (const ch of value) {
    if (ch === "(") depth++;
    else if (ch === ")" && --depth < 0) return false;
  }
  return depth === 0;
}

const TYPE_ALIASES: [RegExp, string][] = [
  [/^int4$|^int$|^integer$|^serial$|^serial4$/, "integer"],
  [/^int8$|^bigint$|^bigserial$|^serial8$/, "bigint"],
  [/^int2$|^smallint$|^smallserial$|^serial2$/, "smallint"],
  [/^bool$/, "boolean"],
  [/^float8$|^double$/, "double precision"],
  [/^float4$/, "real"],
  [/^decimal/, "numeric"],
  [/^varchar/, "character varying"],
  [/^char\b(?! varying)/, "character"],
  [/^timestamptz$/, "timestamp with time zone"],
  [/^timestamp$/, "timestamp without time zone"],
  [/^timetz$/, "time with time zone"],
  [/^time$/, "time without time zone"],
];

/** A SQL type in a canonical spelling, so `INT` and `integer` or `VARCHAR(40)` and `character varying(40)` compare equal. */
export function normalizeType(type: string | null, dialect: SchemaMetadata.Dialect | null): string | null {
  if (type === null) return null;
  let value = type.trim().toLowerCase().replace(/\s+/g, " ").replace(/\s*\(\s*/g, "(").replace(/\s*,\s*/g, ",").replace(/\s*\)/g, ")");
  if (dialect === "sqlite") return value;
  // MySQL display widths (int(11)) carry no meaning; tinyint(1) is how booleans are kept.
  if (dialect === "mysql") value = value.replace(/^(bigint|int|integer|mediumint|smallint)\(\d+\)/, "$1");
  const match = /^([a-z ]+?)(\(.*\))?((?: [a-z ]+)?)$/.exec(value);
  if (!match) return value;
  let base = match[1].trim();
  for (const [pattern, canonical] of TYPE_ALIASES) {
    if (pattern.test(base)) {
      base = base.replace(pattern, canonical);
      break;
    }
  }
  return `${base}${match[2] ?? ""}${match[3] ?? ""}`;
}

const sameName = (a: string, b: string) => a === b || a.toLowerCase() === b.toLowerCase();
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((value, i) => sameName(value, b[i]));

// --- Comparison -----------------------------------------------------------------------------------

function compared<T>(declared: T | null, verified: T | null, differences: string[], hasCatalog: boolean): Compared<T> {
  if (!hasCatalog) return { status: "unverified", declared, verified: null, differences: [] };
  if (declared && verified) return { status: differences.length ? "differs" : "match", declared, verified, differences };
  return { status: declared ? "declared-only" : "verified-only", declared, verified, differences: [] };
}

// The catalog sections one read couldn't report (Catalog.unavailable). What the schema declares in
// them stays unverified: an unreadable section is never evidence that something was removed.
type Unreadable = Set<SchemaMetadata.CatalogSection>;

function columnDifferences(declared: SchemaMetadata.Column, verified: SchemaMetadata.Column, options: ReconcileOptions, unreadable: Unreadable): string[] {
  const differences: string[] = [];
  if (declared.nullable !== null && verified.nullable !== null && declared.nullable !== verified.nullable) differences.push("nullable");
  if (options.sqlDeclarations) {
    if (declared.type !== null && verified.type !== null && normalizeType(declared.type, options.dialect) !== normalizeType(verified.type, options.dialect)) {
      differences.push("type");
    }
    // A serial or identity column's sequence default is how auto-increment is installed.
    const verifiedDefault = verified.autoIncrement && declared.default === null ? null : verified.default;
    if (normalizeExpression(declared.default) !== normalizeExpression(verifiedDefault)) differences.push("default");
    if (!unreadable.has("generated") && normalizeExpression(declared.generated) !== normalizeExpression(verified.generated)) differences.push("generated");
  }
  if (declared.autoIncrement !== verified.autoIncrement) differences.push("autoIncrement");
  return differences;
}

function foreignKeyDifferences(declared: SchemaMetadata.ForeignKey, verified: SchemaMetadata.ForeignKey): string[] {
  const differences: string[] = [];
  if (!sameName(declared.references.table, verified.references.table)) differences.push("references");
  else if (declared.references.columns && verified.references.columns && !sameList(declared.references.columns, verified.references.columns)) {
    differences.push("references");
  }
  // An action the schema doesn't state isn't a difference: the database default applies.
  if (declared.onDelete !== null && declared.onDelete !== verified.onDelete) differences.push("onDelete");
  if (declared.onUpdate !== null && declared.onUpdate !== verified.onUpdate) differences.push("onUpdate");
  return differences;
}

const indexElementKey = (element: SchemaMetadata.IndexColumn) =>
  element.column !== null ? `c:${element.column.toLowerCase()}` : `e:${normalizeExpression(element.expression)}`;

const DEFAULT_METHODS = new Set(["btree"]);

function indexDifferences(declared: SchemaMetadata.Index, verified: SchemaMetadata.Index): string[] {
  const differences: string[] = [];
  if (declared.unique !== verified.unique) differences.push("unique");
  const columns = (index: SchemaMetadata.Index) => index.columns.map(indexElementKey).join(",");
  if (columns(declared) !== columns(verified)) differences.push("columns");
  else if (declared.columns.some((element, i) => (element.direction ?? "ASC") !== (verified.columns[i].direction ?? "ASC"))) {
    differences.push("direction");
  }
  if (normalizeExpression(declared.predicate) !== normalizeExpression(verified.predicate)) differences.push("predicate");
  const method = (value: string | null) => (value === null || DEFAULT_METHODS.has(value.toLowerCase()) ? null : value.toLowerCase());
  if (declared.method !== null && method(declared.method) !== method(verified.method)) differences.push("method");
  return differences;
}

// Pairs declared and verified items: by `identity` when both have one, then by `fallback`.
// Every item ends up in exactly one pair, alone when nothing matched it.
function pair<T>(
  declared: T[],
  verified: T[],
  identity: (item: T) => string | null,
  fallback: (item: T) => string,
): [T | null, T | null][] {
  const pairs: [T | null, T | null][] = [];
  const remaining = [...verified];
  const take = (predicate: (item: T) => boolean) => {
    const index = remaining.findIndex(predicate);
    return index === -1 ? null : remaining.splice(index, 1)[0];
  };
  const unmatched: T[] = [];
  for (const item of declared) {
    const id = identity(item);
    const match = id !== null ? take((candidate) => identity(candidate)?.toLowerCase() === id.toLowerCase()) : null;
    if (match) pairs.push([item, match]);
    else unmatched.push(item);
  }
  for (const item of unmatched) {
    const key = fallback(item);
    const match = take((candidate) => fallback(candidate) === key);
    pairs.push([item, match]);
  }
  for (const item of remaining) pairs.push([null, item]);
  return pairs;
}

function reconcileTable(
  model: string | null,
  declared: Table | null,
  verified: Table | null,
  options: ReconcileOptions,
  hasCatalog: boolean,
  unreadable: Unreadable,
): SchemaMetadata.TableMetadata {
  const empty: Table = { schema: null, name: "", columns: [], primaryKey: null, uniques: [], checks: [], indexes: [], foreignKeys: [], unparsed: [] };
  const d = declared ?? empty;
  const v = verified ?? empty;

  const columns = pair(d.columns, v.columns, (column) => column.name, (column) => column.name.toLowerCase()).map(([dc, vc]) =>
    compared(dc ? { ...dc } : null, vc ? { ...vc, field: dc?.field ?? null } : null, dc && vc ? columnDifferences(dc, vc, options, unreadable) : [], hasCatalog),
  );

  const primaryKey =
    d.primaryKey || v.primaryKey
      ? compared(
          d.primaryKey,
          v.primaryKey,
          d.primaryKey && v.primaryKey && !sameList(d.primaryKey.columns, v.primaryKey.columns) ? ["columns"] : [],
          hasCatalog,
        )
      : null;

  const keyColumns = (key: SchemaMetadata.Key) => key.columns.map((c) => c.toLowerCase()).join(",");
  const uniques = pair(d.uniques, v.uniques, () => null, keyColumns).map(([dk, vk]) => compared(dk, vk, [], hasCatalog));

  const checks =
    hasCatalog && verified && unreadable.has("checks")
      ? d.checks.map((check) => compared(check, null, [], false))
      : pair(d.checks, v.checks, (check) => check.name, (check) => normalizeExpression(check.expression) ?? "").map(([dc, vc]) =>
          compared(dc, vc, dc && vc && normalizeExpression(dc.expression) !== normalizeExpression(vc.expression) ? ["expression"] : [], hasCatalog),
        );

  const indexContent = (index: SchemaMetadata.Index) => `${index.unique}|${index.columns.map(indexElementKey).join(",")}|${normalizeExpression(index.predicate)}`;
  const indexes = pair(d.indexes, v.indexes, (index) => index.name, indexContent).map(([di, vi]) =>
    compared(di, vi, di && vi ? indexDifferences(di, vi) : [], hasCatalog),
  );

  const foreignKeys = pair(d.foreignKeys, v.foreignKeys, () => null, (key) => key.columns.map((c) => c.toLowerCase()).join(",")).map(([dk, vk]) =>
    compared(dk, vk, dk && vk ? foreignKeyDifferences(dk, vk) : [], hasCatalog),
  );

  const children: Compared<unknown>[] = [...columns, ...(primaryKey ? [primaryKey] : []), ...uniques, ...checks, ...indexes, ...foreignKeys];
  const status: SchemaMetadata.Provenance = !hasCatalog
    ? "unverified"
    : declared && verified
      ? children.some((child) => child.status !== "match" && child.status !== "unverified")
        ? "differs"
        : "match"
      : declared
        ? "declared-only"
        : "verified-only";

  return {
    model,
    schema: verified?.schema ?? declared?.schema ?? null,
    name: declared?.name ?? verified!.name,
    status,
    columns,
    primaryKey,
    uniques,
    checks,
    indexes,
    foreignKeys,
    unparsed: [...d.unparsed, ...v.unparsed],
  };
}

// The installed table a declared one is: same name, in the declared schema when there is one.
// PostgreSQL names are exact (declarations hold the name PostgreSQL gives the table: Prisma quotes
// its names, and schema.sql's unquoted ones are folded to lowercase), so "Customer" is never the
// table customer. Elsewhere an exact name is preferred, then a case-insensitive one. Without a
// declared schema, PostgreSQL resolves the name through the connection's search path (the first
// schema in it that has the table, nothing outside it); elsewhere the catalog holds one database's
// tables, and a single candidate is the table. Ambiguity means no match.
function findInstalled(declared: Table, installed: Table[], dialect: SchemaMetadata.Dialect | null, searchPath: string[] | undefined): Table | null {
  const exact = installed.filter((table) => table.name === declared.name);
  const candidates =
    exact.length || dialect === "postgresql" ? exact : installed.filter((table) => sameName(table.name, declared.name));
  const single = (tables: Table[]) => (tables.length === 1 ? tables[0] : null);
  if (declared.schema !== null) return single(candidates.filter((table) => table.schema === declared.schema));
  if (searchPath) {
    for (const schema of searchPath) {
      const inSchema = candidates.filter((table) => table.schema === schema);
      if (inSchema.length) return single(inSchema);
    }
    return null;
  }
  return single(candidates);
}

/** Reconciles each model's declared table with the installed catalog (or none, before any catalog read). */
export function reconcileTables(
  declared: DeclaredTable[],
  catalog: SchemaMetadata.Catalog | null,
  options: ReconcileOptions,
): SchemaMetadata.TableMetadata[] {
  const installed = catalog?.tables ?? [];
  const unreadable: Unreadable = new Set((catalog?.unavailable ?? []).map((entry) => entry.section));
  const used = new Set<Table>();
  const tables = declared.map(({ model, table }) => {
    const match = findInstalled(table, installed.filter((candidate) => !used.has(candidate)), options.dialect, catalog?.searchPath);
    if (match) used.add(match);
    return reconcileTable(model, table, match, options, catalog !== null, unreadable);
  });
  const hidden = new Set((options.hiddenTables ?? []).map((name) => name.toLowerCase()));
  for (const table of installed) {
    if (!used.has(table) && !hidden.has(table.name.toLowerCase())) tables.push(reconcileTable(null, null, table, options, true, unreadable));
  }
  return tables;
}
