import { declareSqlTables } from "./sql-declarations";

// Reads the installed schema from the database catalog, per dialect. The generated project runs
// CATALOG_QUERIES (scripts/acaraje-catalog.ts, through its own database client) and hands back the
// raw rows of each query; normalizeCatalog() turns them into SchemaMetadata.Catalog here in the CLI.
//
// Inspection is read-only: every query is a fixed SELECT over catalog tables, views or pragma
// table functions, so reading the catalog never runs a routine or changes the database. A query may
// list fallbacks, tried in order, for older server versions that lack a catalog column.

export const CATALOG_DIALECTS = ["postgresql", "mysql", "sqlite"] as const;

export type CatalogQuery = {
  /** SQL candidates, tried in order until one succeeds. */
  sql: string[];
  /** Without a required query the installed schema can't be verified at all. */
  required: boolean;
};

const PG_USER_SCHEMAS = `n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_toast%' AND n.nspname NOT LIKE 'pg\\_temp%'`;

// The ordinary views (relkind 'v'; materialized views are 'm') a view query lists, as `c` in `n`.
const PG_PROJECT_VIEWS = `c.relkind = 'v' AND n.nspname = ANY (pg_catalog.current_schemas(false))
  AND (pg_catalog.pg_has_role(c.relowner, 'USAGE') OR pg_catalog.has_table_privilege(c.oid, 'SELECT'))
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend e WHERE e.classid = 'pg_catalog.pg_class'::regclass AND e.objid = c.oid AND e.deptype = 'e')`;

export const CATALOG_QUERIES: Record<SchemaMetadata.Dialect, Record<string, CatalogQuery>> = {
  postgresql: {
    // The panel connection's effective search path (Prisma's ?schema=, a role or database
    // setting...), which decides the table an unqualified name means.
    searchPath: {
      required: true,
      sql: [`SELECT array_to_json(pg_catalog.current_schemas(false))::text AS schemas`],
    },
    columns: {
      required: true,
      sql: [
        `SELECT n.nspname AS schema_name, c.relname AS table_name, a.attname AS column_name, a.attnum AS position,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type, NOT a.attnotnull AS nullable,
       CASE WHEN a.attgenerated = '' THEN pg_catalog.pg_get_expr(d.adbin, d.adrelid) END AS default_value,
       CASE WHEN a.attgenerated <> '' THEN pg_catalog.pg_get_expr(d.adbin, d.adrelid) END AS generated,
       a.attidentity <> '' AS is_identity
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped AND ${PG_USER_SCHEMAS}
ORDER BY n.nspname, c.relname, a.attnum`,
      ],
    },
    constraints: {
      required: true,
      sql: [
        `SELECT n.nspname AS schema_name, c.relname AS table_name, con.conname AS constraint_name, con.contype::text AS kind,
       array_to_json(ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
         JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum ORDER BY k.ord))::text AS columns,
       rn.nspname AS ref_schema, rc.relname AS ref_table,
       array_to_json(ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
         JOIN pg_catalog.pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum ORDER BY k.ord))::text AS ref_columns,
       con.confdeltype::text AS on_delete, con.confupdtype::text AS on_update,
       pg_catalog.pg_get_constraintdef(con.oid, true) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_class rc ON rc.oid = con.confrelid
LEFT JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
WHERE con.contype IN ('p', 'u', 'c', 'f') AND c.relkind IN ('r', 'p') AND ${PG_USER_SCHEMAS}
ORDER BY n.nspname, c.relname, con.conname`,
      ],
    },
    indexes: {
      required: true,
      sql: [
        `SELECT n.nspname AS schema_name, t.relname AS table_name, i.relname AS index_name, ix.indisunique AS is_unique,
       am.amname AS method, pg_catalog.pg_get_expr(ix.indpred, ix.indrelid) AS predicate,
       array_to_json(ARRAY(SELECT json_build_object('text', pg_catalog.pg_get_indexdef(ix.indexrelid, k, true),
           'attnum', ix.indkey[k - 1], 'desc', (ix.indoption[k - 1] & 1) = 1)
         FROM generate_series(1, ix.indnkeyatts) AS k ORDER BY k))::text AS elements
FROM pg_catalog.pg_index ix
JOIN pg_catalog.pg_class i ON i.oid = ix.indexrelid
JOIN pg_catalog.pg_class t ON t.oid = ix.indrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
JOIN pg_catalog.pg_am am ON am.oid = i.relam
WHERE ${PG_USER_SCHEMAS}
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint con WHERE con.conindid = ix.indexrelid AND con.contype IN ('p', 'u', 'x'))
ORDER BY n.nspname, t.relname, i.relname`,
      ],
    },
    // Routines in the panel connection's search path, by information_schema.routines' rule: listed
    // when the role owns the routine (or belongs to the owning role) or may execute it, with its
    // definition only when it owns it. pg_get_functiondef alone would show any routine's body.
    routines: {
      required: false,
      sql: [
        `SELECT n.nspname AS schema_name, p.proname AS routine_name, p.prokind::text AS kind,
       pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       pg_catalog.pg_get_function_result(p.oid) AS returns, l.lanname AS language,
       array_to_json(COALESCE(p.proargnames, ARRAY[]::text[]))::text AS argument_names,
       array_to_json(COALESCE(p.proargmodes::text[], ARRAY[]::text[]))::text AS argument_modes,
       array_to_json(ARRAY(SELECT pg_catalog.format_type(u.t, NULL)
         FROM unnest(COALESCE(p.proallargtypes, p.proargtypes::oid[])) WITH ORDINALITY AS u(t, o) ORDER BY u.o))::text AS argument_types,
       CASE WHEN p.prokind IN ('a', 'w') OR NOT pg_catalog.pg_has_role(p.proowner, 'USAGE') THEN NULL
         ELSE pg_catalog.pg_get_functiondef(p.oid) END AS definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_language l ON l.oid = p.prolang
WHERE n.nspname = ANY (pg_catalog.current_schemas(false))
  AND (pg_catalog.pg_has_role(p.proowner, 'USAGE') OR pg_catalog.has_function_privilege(p.oid, 'EXECUTE'))
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
ORDER BY n.nspname, p.proname, identity_arguments`,
      ],
    },
    // Ordinary views in the panel connection's search path that the role owns (or belongs to the
    // owning role of) or may SELECT from, with the definition only when it owns the view, like
    // routines. Views an extension installed aren't the project's.
    views: {
      required: false,
      sql: [
        `SELECT n.nspname AS schema_name, c.relname AS view_name,
       CASE WHEN pg_catalog.pg_has_role(c.relowner, 'USAGE') THEN pg_catalog.pg_get_viewdef(c.oid, true) END AS definition
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE ${PG_PROJECT_VIEWS}
ORDER BY n.nspname, c.relname`,
      ],
    },
    viewColumns: {
      required: false,
      sql: [
        `SELECT n.nspname AS schema_name, c.relname AS view_name, a.attname AS column_name, a.attnum AS position,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE a.attnum > 0 AND NOT a.attisdropped AND ${PG_PROJECT_VIEWS}
ORDER BY n.nspname, c.relname, a.attnum`,
      ],
    },
    // The relations each view's rewrite rule reads (one row per relation, not per column).
    viewDependencies: {
      required: false,
      sql: [
        `SELECT DISTINCT n.nspname AS schema_name, c.relname AS view_name, rn.nspname AS ref_schema, r.relname AS ref_name,
       r.relkind::text AS ref_kind
FROM pg_catalog.pg_rewrite rw
JOIN pg_catalog.pg_class c ON c.oid = rw.ev_class
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_depend d ON d.classid = 'pg_catalog.pg_rewrite'::regclass AND d.objid = rw.oid
  AND d.refclassid = 'pg_catalog.pg_class'::regclass
JOIN pg_catalog.pg_class r ON r.oid = d.refobjid
JOIN pg_catalog.pg_namespace rn ON rn.oid = r.relnamespace
WHERE r.oid <> c.oid AND ${PG_PROJECT_VIEWS}
ORDER BY n.nspname, c.relname, rn.nspname, r.relname`,
      ],
    },
    // What each view carries besides its definition: its options (CREATE OR REPLACE VIEW resets
    // them unless stated again), and what only survives replacing it in place: privileges granted on
    // it, triggers, rules, comments, column defaults and an owner other than the connection's role.
    viewSettings: {
      required: false,
      sql: [
        `SELECT n.nspname AS schema_name, c.relname AS view_name,
       array_to_json(COALESCE(c.reloptions, '{}'::text[]))::text AS options,
       c.relacl IS NOT NULL AS granted,
       pg_catalog.pg_get_userbyid(c.relowner) <> current_user AS other_owner,
       array_to_json(ARRAY(SELECT t.tgname::text FROM pg_catalog.pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal ORDER BY t.tgname))::text AS triggers,
       EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite r WHERE r.ev_class = c.oid AND r.rulename <> '_RETURN') AS rules,
       EXISTS (SELECT 1 FROM pg_catalog.pg_description d WHERE d.classoid = 'pg_catalog.pg_class'::regclass AND d.objoid = c.oid) AS commented,
       EXISTS (SELECT 1 FROM pg_catalog.pg_attrdef ad WHERE ad.adrelid = c.oid) AS column_defaults
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE ${PG_PROJECT_VIEWS}
ORDER BY n.nspname, c.relname`,
      ],
    },
  },

  mysql: {
    // GENERATED is a reserved word from MySQL 8.0, so that alias must stay quoted.
    columns: {
      required: true,
      sql: [
        `SELECT c.TABLE_SCHEMA AS schema_name, c.TABLE_NAME AS table_name, c.COLUMN_NAME AS column_name,
       c.ORDINAL_POSITION AS position, c.COLUMN_TYPE AS data_type, c.IS_NULLABLE AS is_nullable,
       c.COLUMN_DEFAULT AS default_value, c.EXTRA AS extra, c.GENERATION_EXPRESSION AS \`generated\`
FROM information_schema.COLUMNS c
JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE'
ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`,
      ],
    },
    keys: {
      required: true,
      sql: [
        `SELECT tc.TABLE_SCHEMA AS schema_name, tc.TABLE_NAME AS table_name, tc.CONSTRAINT_NAME AS constraint_name,
       tc.CONSTRAINT_TYPE AS kind, k.COLUMN_NAME AS column_name, k.ORDINAL_POSITION AS position,
       k.REFERENCED_TABLE_SCHEMA AS ref_schema, k.REFERENCED_TABLE_NAME AS ref_table, k.REFERENCED_COLUMN_NAME AS ref_column,
       rc.DELETE_RULE AS on_delete, rc.UPDATE_RULE AS on_update
FROM information_schema.TABLE_CONSTRAINTS tc
JOIN information_schema.KEY_COLUMN_USAGE k
  ON k.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = tc.CONSTRAINT_NAME AND k.TABLE_NAME = tc.TABLE_NAME
LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
  ON rc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND rc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME AND rc.TABLE_NAME = tc.TABLE_NAME
WHERE tc.TABLE_SCHEMA = DATABASE() AND tc.CONSTRAINT_TYPE IN ('PRIMARY KEY', 'UNIQUE', 'FOREIGN KEY')
ORDER BY tc.TABLE_NAME, tc.CONSTRAINT_NAME, k.ORDINAL_POSITION`,
      ],
    },
    checks: {
      required: false,
      sql: [
        `SELECT tc.TABLE_SCHEMA AS schema_name, tc.TABLE_NAME AS table_name, cc.CONSTRAINT_NAME AS constraint_name,
       cc.CHECK_CLAUSE AS expression
FROM information_schema.CHECK_CONSTRAINTS cc
JOIN information_schema.TABLE_CONSTRAINTS tc
  ON tc.CONSTRAINT_SCHEMA = cc.CONSTRAINT_SCHEMA AND tc.CONSTRAINT_NAME = cc.CONSTRAINT_NAME AND tc.CONSTRAINT_TYPE = 'CHECK'
WHERE cc.CONSTRAINT_SCHEMA = DATABASE()
ORDER BY tc.TABLE_NAME, cc.CONSTRAINT_NAME`,
      ],
    },
    indexes: {
      required: true,
      sql: [
        `SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS table_name, INDEX_NAME AS index_name, NON_UNIQUE AS non_unique,
       SEQ_IN_INDEX AS position, COLUMN_NAME AS column_name, EXPRESSION AS expression, COLLATION AS collation,
       INDEX_TYPE AS method
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
        // MySQL before 8.0.13 has no functional indexes and no EXPRESSION column.
        `SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS table_name, INDEX_NAME AS index_name, NON_UNIQUE AS non_unique,
       SEQ_IN_INDEX AS position, COLUMN_NAME AS column_name, NULL AS expression, COLLATION AS collation,
       INDEX_TYPE AS method
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
      ],
    },
    routines: {
      required: false,
      sql: [
        `SELECT ROUTINE_SCHEMA AS schema_name, ROUTINE_NAME AS routine_name, SPECIFIC_NAME AS specific_name,
       ROUTINE_TYPE AS kind, DTD_IDENTIFIER AS returns, ROUTINE_BODY AS language, ROUTINE_DEFINITION AS definition
FROM information_schema.ROUTINES
WHERE ROUTINE_SCHEMA = DATABASE()
ORDER BY ROUTINE_NAME, ROUTINE_TYPE`,
      ],
    },
    parameters: {
      required: false,
      sql: [
        `SELECT SPECIFIC_SCHEMA AS schema_name, SPECIFIC_NAME AS specific_name, ROUTINE_TYPE AS kind,
       ORDINAL_POSITION AS position, PARAMETER_MODE AS mode, PARAMETER_NAME AS parameter_name, DTD_IDENTIFIER AS data_type
FROM information_schema.PARAMETERS
WHERE SPECIFIC_SCHEMA = DATABASE() AND ORDINAL_POSITION > 0
ORDER BY SPECIFIC_NAME, ORDINAL_POSITION`,
      ],
    },
    // VIEW_DEFINITION is empty unless the user defined the view or holds SHOW VIEW on it.
    views: {
      required: false,
      sql: [
        `SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS view_name, VIEW_DEFINITION AS definition
FROM information_schema.VIEWS
WHERE TABLE_SCHEMA = DATABASE()
ORDER BY TABLE_NAME`,
      ],
    },
    viewColumns: {
      required: false,
      sql: [
        `SELECT c.TABLE_SCHEMA AS schema_name, c.TABLE_NAME AS view_name, c.COLUMN_NAME AS column_name,
       c.ORDINAL_POSITION AS position, c.COLUMN_TYPE AS data_type, c.IS_NULLABLE AS is_nullable
FROM information_schema.COLUMNS c
JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'VIEW'
ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`,
      ],
    },
    // VIEW_TABLE_USAGE exists from MySQL 8.0.13; older servers (and MariaDB) can't say what a view reads.
    viewDependencies: {
      required: false,
      sql: [
        `SELECT u.VIEW_SCHEMA AS schema_name, u.VIEW_NAME AS view_name, u.TABLE_SCHEMA AS ref_schema, u.TABLE_NAME AS ref_name,
       t.TABLE_TYPE AS ref_kind
FROM information_schema.VIEW_TABLE_USAGE u
LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = u.TABLE_SCHEMA AND t.TABLE_NAME = u.TABLE_NAME
WHERE u.VIEW_SCHEMA = DATABASE()
ORDER BY u.VIEW_NAME, u.TABLE_SCHEMA, u.TABLE_NAME`,
      ],
    },
    // CREATE OR REPLACE VIEW resets these unless they are stated again. ALGORITHM isn't in
    // information_schema: scripts/acaraje-catalog.ts reads it with SHOW CREATE VIEW (viewAlgorithms).
    viewSettings: {
      required: false,
      sql: [
        `SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS view_name, DEFINER AS definer, SECURITY_TYPE AS security_type,
       CHECK_OPTION AS check_option
FROM information_schema.VIEWS
WHERE TABLE_SCHEMA = DATABASE()
ORDER BY TABLE_NAME`,
      ],
    },
  },

  sqlite: {
    // SQLite keeps each table's and index's CREATE text: it is the installed definition.
    objects: {
      required: true,
      sql: [
        `SELECT type, name, tbl_name AS table_name, sql FROM sqlite_master
WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND sql IS NOT NULL
ORDER BY type DESC, name`,
      ],
    },
    columns: {
      required: true,
      sql: [
        `SELECT m.name AS table_name, p.cid AS position, p.name AS column_name, p.type AS data_type, p."notnull" AS not_null,
       p.dflt_value AS default_value, p.pk AS pk, p.hidden AS hidden
FROM sqlite_master m JOIN pragma_table_xinfo(m.name) p
WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
ORDER BY m.name, p.cid`,
        // Before SQLite 3.26 there is no table_xinfo, and no generated columns.
        `SELECT m.name AS table_name, p.cid AS position, p.name AS column_name, p.type AS data_type, p."notnull" AS not_null,
       p.dflt_value AS default_value, p.pk AS pk, 0 AS hidden
FROM sqlite_master m JOIN pragma_table_info(m.name) p
WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
ORDER BY m.name, p.cid`,
      ],
    },
    foreignKeys: {
      required: true,
      sql: [
        `SELECT m.name AS table_name, f.id AS id, f.seq AS position, f."table" AS ref_table, f."from" AS column_name,
       f."to" AS ref_column, f.on_delete AS on_delete, f.on_update AS on_update
FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
ORDER BY m.name, f.id, f.seq`,
      ],
    },
    indexes: {
      required: true,
      sql: [
        `SELECT m.name AS table_name, il.name AS index_name, il."unique" AS is_unique, il.origin AS origin,
       ii.seqno AS position, ii.cid AS cid, ii.name AS column_name, ii."desc" AS is_desc
FROM sqlite_master m JOIN pragma_index_list(m.name) il JOIN pragma_index_xinfo(il.name) ii
WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND ii.key = 1
ORDER BY m.name, il.name, ii.seqno`,
      ],
    },
    // SQLite keeps each view's CREATE VIEW text. table_info works on views too, but fails for all of
    // them when one view reads a table that no longer exists: the views are then reported unreadable.
    views: {
      required: false,
      sql: [
        `SELECT name AS view_name, sql AS definition FROM sqlite_master
WHERE type = 'view' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
ORDER BY name`,
      ],
    },
    viewColumns: {
      required: false,
      sql: [
        `SELECT m.name AS view_name, p.cid AS position, p.name AS column_name, p.type AS data_type
FROM sqlite_master m JOIN pragma_table_info(m.name) p
WHERE m.type = 'view' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
ORDER BY m.name, p.cid`,
      ],
    },
    // The triggers on each view (INSTEAD OF), with their CREATE TRIGGER text: dropping the view
    // drops them, so an edit creates them again.
    viewSettings: {
      required: false,
      sql: [
        `SELECT t.tbl_name AS view_name, t.name AS trigger_name, t.sql AS definition FROM sqlite_master t
WHERE t.type = 'trigger' AND t.tbl_name IN (SELECT v.name FROM sqlite_master v WHERE v.type = 'view')
ORDER BY t.tbl_name, t.name`,
      ],
    },
  },
};

// No catalog declares a key for an ordinary view, so a view row has no identity the panel could use.
const VIEW_KEYS: SchemaMetadata.Unavailable = {
  section: "view-keys",
  kind: "unsupported",
  reason: "Views have no primary or unique key in the database catalog, so their rows have no identity.",
};

const UNSUPPORTED: Record<SchemaMetadata.Dialect, SchemaMetadata.Unavailable[]> = {
  postgresql: [VIEW_KEYS],
  mysql: [VIEW_KEYS],
  sqlite: [
    { section: "routines", kind: "unsupported", reason: "SQLite has no stored functions or procedures." },
    { section: "view-dependencies", kind: "unsupported", reason: "SQLite doesn't record which tables or views a view reads." },
    VIEW_KEYS,
  ],
};

/** What each query returned: its rows, or why it failed. */
export type QueryResults = Record<string, { rows: unknown[] } | { error: string }>;

type Row = Record<string, unknown>;

function text(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  return null;
}

function nonEmpty(value: unknown): string | null {
  const result = text(value);
  return result !== null && result.trim() !== "" ? result : null;
}

function num(value: unknown): number {
  const parsed = Number(text(value) ?? NaN);
  return Number.isFinite(parsed) ? parsed : 0;
}

// Booleans arrive as true/false, 1/0, "t"/"f", "YES"/"NO" or "1"/"0" depending on the driver.
function bool(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  const result = text(value)?.toLowerCase();
  return result === "1" || result === "t" || result === "true" || result === "yes";
}

// A JSON array the query built as text (or that the driver already decoded).
function jsonArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  const raw = text(value);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const rowsOf = (results: QueryResults, name: string): Row[] => {
  const result = results[name];
  return result && "rows" in result && Array.isArray(result.rows) ? (result.rows as Row[]) : [];
};

const failed = (results: QueryResults, name: string): string | null => {
  const result = results[name];
  if (!result) return `the ${name} query didn't run`;
  return "error" in result ? result.error : null;
};

export function routineId(schema: string | null, signature: string): string {
  return [schema ?? "", signature].map(encodeURIComponent).join("/");
}

/** A view's id: its schema and name, each URI-encoded, so it is safe in a route segment. */
export function viewId(schema: string | null, name: string): string {
  return [schema ?? "", name].map(encodeURIComponent).join("/");
}

const tableKey = (schema: string | null, name: string) => `${schema ?? ""}\u0000${name}`;

// Tables in first-seen order, created on demand.
class Tables {
  private byKey = new Map<string, SchemaMetadata.Table>();
  get(schema: string | null, name: string): SchemaMetadata.Table {
    const key = tableKey(schema, name);
    let table = this.byKey.get(key);
    if (!table) {
      table = { schema, name, columns: [], primaryKey: null, uniques: [], checks: [], indexes: [], foreignKeys: [], unparsed: [] };
      this.byKey.set(key, table);
    }
    return table;
  }
  list(): SchemaMetadata.Table[] {
    return [...this.byKey.values()];
  }
}

// Groups rows that share a key, keeping first-seen order.
function groupRows(rows: Row[], key: (row: Row) => string): Row[][] {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  return [...groups.values()];
}

const ACTION_NAMES: Record<string, SchemaMetadata.ReferentialAction> = {
  CASCADE: "CASCADE",
  RESTRICT: "RESTRICT",
  "NO ACTION": "NO ACTION",
  "SET NULL": "SET NULL",
  "SET DEFAULT": "SET DEFAULT",
};

function action(value: unknown): SchemaMetadata.ReferentialAction | null {
  return ACTION_NAMES[(text(value) ?? "").toUpperCase()] ?? null;
}

// --- Views (every dialect) ------------------------------------------------------------------------

const DEPENDENCY_KINDS: Record<string, SchemaMetadata.ViewDependency["kind"]> = {
  // pg_class.relkind
  r: "table",
  p: "table",
  v: "view",
  m: "materialized-view",
  f: "foreign-table",
  // information_schema.TABLES.TABLE_TYPE
  "BASE TABLE": "table",
  VIEW: "view",
};

const HIDDEN_VIEW_DEFINITIONS: Record<SchemaMetadata.Dialect, string> = {
  postgresql: "PostgreSQL shows a view's definition here only to its owner (or a member of the owning role), so the panel's database role can't read the others.",
  mysql: "MySQL shows a view's definition only to its definer or a user with the SHOW VIEW privilege on it.",
  sqlite: "SQLite didn't return the definition of some views.",
};

/**
 * The ordinary views one catalog read listed, or null when they couldn't be read: their output
 * columns are what a panel page queries, so a view without them isn't listed at all. Dependencies
 * and definitions are optional details, recorded as unavailable when missing.
 */
function catalogViews(dialect: SchemaMetadata.Dialect, results: QueryResults, unavailable: SchemaMetadata.Unavailable[]): SchemaMetadata.View[] | null {
  const error = failed(results, "views") ?? failed(results, "viewColumns");
  if (error) {
    unavailable.push({ section: "views", kind: "inaccessible", reason: error });
    return null;
  }

  const keyOf = (row: Row) => tableKey(text(row.schema_name), text(row.view_name)!);
  const columns = new Map(groupRows(rowsOf(results, "viewColumns"), keyOf).map((group) => [keyOf(group[0]), group]));

  let dependencies: Map<string, Row[]> | null = null;
  if (dialect !== "sqlite") {
    const dependencyError = failed(results, "viewDependencies");
    if (dependencyError === null) {
      dependencies = new Map(groupRows(rowsOf(results, "viewDependencies"), keyOf).map((group) => [keyOf(group[0]), group]));
    } else if (dialect === "mysql") {
      unavailable.push({
        section: "view-dependencies",
        kind: "unsupported",
        reason: `What each view reads couldn't be listed (${dependencyError}); MySQL before 8.0.13 has no VIEW_TABLE_USAGE.`,
      });
    } else {
      unavailable.push({ section: "view-dependencies", kind: "inaccessible", reason: dependencyError });
    }
  }

  const settingsOf = viewSettingsReader(dialect, results, keyOf, unavailable);

  const views = rowsOf(results, "views").map((row): SchemaMetadata.View => {
    const schema = text(row.schema_name);
    const name = text(row.view_name)!;
    const key = keyOf(row);
    return {
      id: viewId(schema, name),
      schema,
      name,
      columns: (columns.get(key) ?? [])
        .sort((a, b) => num(a.position) - num(b.position))
        .map((column) => ({
          name: text(column.column_name)!,
          type: nonEmpty(column.data_type),
          // Only MySQL derives a view column's nullability; PostgreSQL and SQLite report every one as nullable.
          nullable: dialect === "mysql" ? bool(column.is_nullable) : null,
        })),
      definition: nonEmpty(row.definition),
      dependsOn: dependencies
        ? (dependencies.get(key) ?? []).map((dependency) => ({
            schema: text(dependency.ref_schema),
            name: text(dependency.ref_name)!,
            kind: DEPENDENCY_KINDS[text(dependency.ref_kind) ?? ""] ?? "other",
          }))
        : null,
      settings: settingsOf(key),
    };
  });

  if (views.some((view) => view.definition === null)) {
    unavailable.push({ section: "view-definitions", kind: "inaccessible", reason: HIDDEN_VIEW_DEFINITIONS[dialect] });
  }
  return views;
}

const NO_VIEW_SETTINGS: SchemaMetadata.ViewSettings = {
  options: [],
  definer: null,
  security: null,
  checkOption: null,
  algorithm: null,
  triggers: [],
  keptOnlyInPlace: [],
};

/**
 * Each view's settings (see SchemaMetadata.ViewSettings), by view key; null for every view when
 * they couldn't be read (recorded as unavailable), since a change then can't tell what it would lose.
 */
function viewSettingsReader(
  dialect: SchemaMetadata.Dialect,
  results: QueryResults,
  keyOf: (row: Row) => string,
  unavailable: SchemaMetadata.Unavailable[],
): (key: string) => SchemaMetadata.ViewSettings | null {
  const error = failed(results, "viewSettings");
  if (error) {
    unavailable.push({ section: "view-settings", kind: "inaccessible", reason: error });
    return () => null;
  }
  const rows = rowsOf(results, "viewSettings");

  if (dialect === "sqlite") {
    const triggers = new Map(groupRows(rows, keyOf).map((group) => [keyOf(group[0]), group]));
    return (key) => ({
      ...NO_VIEW_SETTINGS,
      triggers: (triggers.get(key) ?? []).map((row) => ({ name: text(row.trigger_name)!, definition: nonEmpty(row.definition) })),
    });
  }

  const byView = new Map(rows.map((row) => [keyOf(row), row]));
  if (dialect === "postgresql") {
    return (key) => {
      const row = byView.get(key);
      if (!row) return null;
      const keptOnlyInPlace = [
        bool(row.granted) ? "privileges granted on it" : null,
        bool(row.rules) ? "rules" : null,
        bool(row.commented) ? "comments" : null,
        bool(row.column_defaults) ? "column defaults" : null,
        bool(row.other_owner) ? "its owner (role)" : null,
      ].filter((entry): entry is string => entry !== null);
      return {
        ...NO_VIEW_SETTINGS,
        options: jsonArray<string>(row.options),
        triggers: jsonArray<string>(row.triggers).map((name) => ({ name, definition: null })),
        keptOnlyInPlace,
      };
    };
  }

  // MySQL: ALGORITHM comes from SHOW CREATE VIEW, run per view by the catalog script.
  const algorithms = failed(results, "viewAlgorithms") === null ? new Map(rowsOf(results, "viewAlgorithms").map((row) => [keyOf(row), nonEmpty(row.algorithm)])) : new Map<string, string | null>();
  return (key) => {
    const row = byView.get(key);
    if (!row) return null;
    return {
      ...NO_VIEW_SETTINGS,
      definer: nonEmpty(row.definer),
      security: nonEmpty(row.security_type)?.toUpperCase() ?? null,
      checkOption: nonEmpty(row.check_option)?.toUpperCase() ?? null,
      algorithm: algorithms.get(key)?.toUpperCase() ?? null,
    };
  };
}

// --- PostgreSQL -----------------------------------------------------------------------------------

// pg_constraint.confdeltype / confupdtype codes.
const PG_ACTIONS: Record<string, SchemaMetadata.ReferentialAction> = {
  a: "NO ACTION",
  r: "RESTRICT",
  c: "CASCADE",
  n: "SET NULL",
  d: "SET DEFAULT",
};

// pg_get_constraintdef gives "CHECK ((price >= 0))" (possibly with NOT VALID): keep the expression.
function pgCheckExpression(definition: string): string {
  const match = /^CHECK\s*\(([\s\S]*)\)(\s+NOT\s+VALID)?\s*$/i.exec(definition.trim());
  let expression = match ? match[1].trim() : definition.trim();
  while (expression.startsWith("(") && expression.endsWith(")") && balanced(expression.slice(1, -1))) {
    expression = expression.slice(1, -1).trim();
  }
  return expression;
}

function balanced(value: string): boolean {
  let depth = 0;
  let quote: string | null = null;
  for (const ch of value) {
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth < 0) return false;
  }
  return depth === 0;
}

const PG_ROUTINE_KINDS: Record<string, SchemaMetadata.Routine["kind"]> = { f: "function", p: "procedure", a: "aggregate", w: "window" };
const PG_MODES: Record<string, SchemaMetadata.Parameter["mode"]> = { i: "IN", o: "OUT", b: "INOUT", v: "VARIADIC", t: "TABLE" };

function postgresCatalog(results: QueryResults): SchemaMetadata.Catalog {
  const tables = new Tables();
  for (const row of rowsOf(results, "columns")) {
    const defaultValue = nonEmpty(row.default_value);
    tables.get(text(row.schema_name), text(row.table_name)!).columns.push({
      name: text(row.column_name)!,
      field: null,
      type: nonEmpty(row.data_type),
      nullable: bool(row.nullable),
      default: defaultValue,
      generated: nonEmpty(row.generated),
      autoIncrement: bool(row.is_identity) || (defaultValue !== null && /^nextval\(/i.test(defaultValue)),
    });
  }

  for (const row of rowsOf(results, "constraints")) {
    const table = tables.get(text(row.schema_name), text(row.table_name)!);
    const name = text(row.constraint_name);
    const columns = jsonArray<string>(row.columns);
    switch (text(row.kind)) {
      case "p":
        table.primaryKey = { name, columns };
        break;
      case "u":
        table.uniques.push({ name, columns });
        break;
      case "c":
        table.checks.push({ name, column: null, expression: pgCheckExpression(text(row.definition) ?? "") });
        break;
      case "f":
        table.foreignKeys.push({
          name,
          columns,
          references: { schema: text(row.ref_schema), table: text(row.ref_table) ?? "", columns: jsonArray<string>(row.ref_columns) },
          onDelete: PG_ACTIONS[text(row.on_delete) ?? ""] ?? null,
          onUpdate: PG_ACTIONS[text(row.on_update) ?? ""] ?? null,
        });
        break;
    }
  }

  for (const row of rowsOf(results, "indexes")) {
    const elements = jsonArray<{ text?: string; attnum?: number; desc?: boolean }>(row.elements);
    tables.get(text(row.schema_name), text(row.table_name)!).indexes.push({
      name: text(row.index_name),
      unique: bool(row.is_unique),
      columns: elements.map((element) => {
        const value = element.text ?? "";
        const isColumn = Number(element.attnum) !== 0;
        return {
          column: isColumn ? value.replace(/^"(.*)"$/, "$1").replace(/""/g, '"') : null,
          expression: isColumn ? null : value.replace(/^\((.*)\)$/s, "$1"),
          direction: element.desc ? "DESC" : null,
        };
      }),
      predicate: nonEmpty(row.predicate),
      method: nonEmpty(row.method),
    });
  }

  const unavailable: SchemaMetadata.Unavailable[] = [];
  let routines: SchemaMetadata.Routine[] | null = null;
  const routineError = failed(results, "routines");
  if (routineError) {
    unavailable.push({ section: "routines", kind: "inaccessible", reason: routineError });
  } else {
    const rows = rowsOf(results, "routines");
    // pg_get_functiondef always gives a function's or procedure's definition, so a missing one was
    // withheld (aggregates and window functions have none to give).
    if (rows.some((row) => nonEmpty(row.definition) === null && text(row.kind) !== "a" && text(row.kind) !== "w")) {
      unavailable.push({
        section: "routine-definitions",
        kind: "inaccessible",
        reason: "PostgreSQL shows a routine's definition only to its owner (or a member of the owning role), so the panel's database role can't read the others.",
      });
    }
    routines = rows.map((row) => {
      const schema = text(row.schema_name);
      const name = text(row.routine_name)!;
      const names = jsonArray<string>(row.argument_names);
      const modes = jsonArray<string>(row.argument_modes);
      const types = jsonArray<string>(row.argument_types);
      const kind = PG_ROUTINE_KINDS[text(row.kind) ?? ""] ?? "function";
      const signature = `${name}(${text(row.identity_arguments) ?? ""})`;
      return {
        id: routineId(schema, signature),
        schema,
        name,
        kind,
        signature,
        parameters: types.map((type, i) => ({ name: nonEmpty(names[i]), type, mode: PG_MODES[modes[i] ?? "i"] ?? "IN" })),
        returns: kind === "procedure" ? null : nonEmpty(row.returns),
        language: nonEmpty(row.language),
        definition: nonEmpty(row.definition),
      };
    });
  }

  const [searchPathRow] = rowsOf(results, "searchPath");
  const searchPath = searchPathRow ? jsonArray<string>(searchPathRow.schemas) : [];
  const views = catalogViews("postgresql", results, unavailable);
  return { dialect: "postgresql", tables: tables.list(), routines, views, unavailable, searchPath };
}

// --- MySQL ----------------------------------------------------------------------------------------

function mysqlCatalog(results: QueryResults): SchemaMetadata.Catalog {
  const tables = new Tables();
  for (const row of rowsOf(results, "columns")) {
    const extra = (text(row.extra) ?? "").toLowerCase();
    const generated = nonEmpty(row.generated);
    tables.get(text(row.schema_name), text(row.table_name)!).columns.push({
      name: text(row.column_name)!,
      field: null,
      type: nonEmpty(row.data_type),
      nullable: bool(row.is_nullable),
      // A generated column reports no default.
      default: generated ? null : text(row.default_value),
      generated,
      autoIncrement: extra.includes("auto_increment"),
    });
  }

  const keyGroups = groupRows(rowsOf(results, "keys"), (row) => `${text(row.table_name)}\u0000${text(row.constraint_name)}`);
  const constraintNames = new Set<string>();
  for (const group of keyGroups) {
    const first = group[0];
    const table = tables.get(text(first.schema_name), text(first.table_name)!);
    const name = text(first.constraint_name);
    constraintNames.add(`${table.name}\u0000${name}`);
    const columns = group.sort((a, b) => num(a.position) - num(b.position)).map((row) => text(row.column_name)!);
    switch (text(first.kind)) {
      case "PRIMARY KEY":
        table.primaryKey = { name, columns };
        break;
      case "UNIQUE":
        table.uniques.push({ name, columns });
        break;
      case "FOREIGN KEY":
        table.foreignKeys.push({
          name,
          columns,
          references: {
            schema: text(first.ref_schema),
            table: text(first.ref_table) ?? "",
            columns: group.map((row) => text(row.ref_column)!),
          },
          onDelete: action(first.on_delete),
          onUpdate: action(first.on_update),
        });
        break;
    }
  }

  const unavailable: SchemaMetadata.Unavailable[] = [];
  const checkError = failed(results, "checks");
  if (checkError) {
    // MySQL before 8.0.16 has no CHECK_CONSTRAINTS view (and ignored CHECK clauses).
    unavailable.push({ section: "checks", kind: "unsupported", reason: `CHECK constraints couldn't be read (${checkError}); MySQL before 8.0.16 doesn't keep them.` });
  } else {
    for (const row of rowsOf(results, "checks")) {
      tables.get(text(row.schema_name), text(row.table_name)!).checks.push({
        name: text(row.constraint_name),
        column: null,
        expression: pgCheckExpression(`CHECK (${text(row.expression) ?? ""})`),
      });
    }
  }

  // Every key is also an index in MySQL; those are listed as keys, not again as indexes.
  const indexGroups = groupRows(rowsOf(results, "indexes"), (row) => `${text(row.table_name)}\u0000${text(row.index_name)}`);
  for (const group of indexGroups) {
    const first = group[0];
    const table = tables.get(text(first.schema_name), text(first.table_name)!);
    const name = text(first.index_name);
    if (name === "PRIMARY" || constraintNames.has(`${table.name}\u0000${name}`)) continue;
    table.indexes.push({
      name,
      unique: !bool(first.non_unique),
      columns: group
        .sort((a, b) => num(a.position) - num(b.position))
        .map((row) => {
          const column = nonEmpty(row.column_name);
          return {
            column,
            expression: column ? null : (nonEmpty(row.expression) ?? "").replace(/^\((.*)\)$/s, "$1") || null,
            direction: text(row.collation) === "D" ? ("DESC" as const) : null,
          };
        }),
      predicate: null,
      method: nonEmpty(first.method),
    });
  }

  let routines: SchemaMetadata.Routine[] | null = null;
  const routineError = failed(results, "routines") ?? failed(results, "parameters");
  if (routineError) {
    unavailable.push({ section: "routines", kind: "inaccessible", reason: routineError });
  } else {
    const parameters = groupRows(rowsOf(results, "parameters"), (row) => `${text(row.kind)}\u0000${text(row.specific_name)}`);
    const paramsOf = new Map(parameters.map((group) => [`${text(group[0].kind)}\u0000${text(group[0].specific_name)}`, group]));
    let hiddenDefinitions = false;
    routines = rowsOf(results, "routines").map((row) => {
      const schema = text(row.schema_name);
      const name = text(row.routine_name)!;
      const kind = text(row.kind) === "PROCEDURE" ? "procedure" : "function";
      const params = (paramsOf.get(`${text(row.kind)}\u0000${text(row.specific_name)}`) ?? [])
        .sort((a, b) => num(a.position) - num(b.position))
        .map((param) => ({
          name: nonEmpty(param.parameter_name),
          type: text(param.data_type) ?? "",
          mode: (nonEmpty(param.mode) ?? "IN").toUpperCase() as SchemaMetadata.Parameter["mode"],
        }));
      const signature = `${name}(${params.filter((p) => p.mode !== "OUT" || kind === "procedure").map((p) => p.type).join(", ")})`;
      const definition = nonEmpty(row.definition);
      if (definition === null) hiddenDefinitions = true;
      return {
        // Functions and procedures may share a name in MySQL.
        id: routineId(schema, `${kind}:${signature}`),
        schema,
        name,
        kind,
        signature,
        parameters: params,
        returns: kind === "function" ? nonEmpty(row.returns) : null,
        language: nonEmpty(row.language),
        definition,
      };
    });
    if (hiddenDefinitions) {
      unavailable.push({
        section: "routine-definitions",
        kind: "inaccessible",
        reason: "MySQL shows a routine's definition only to its definer or a user with the SHOW_ROUTINE (or SELECT on mysql.proc) privilege.",
      });
    }
  }

  const views = catalogViews("mysql", results, unavailable);
  return { dialect: "mysql", tables: tables.list(), routines, views, unavailable };
}

// --- SQLite ---------------------------------------------------------------------------------------

function sqliteCatalog(results: QueryResults): SchemaMetadata.Catalog {
  const objects = rowsOf(results, "objects");
  // The installed CREATE TABLE / CREATE INDEX text, read like a schema file: it carries what the
  // pragmas don't (CHECK expressions, generated expressions, index expressions and predicates).
  const installed = declareSqlTables(objects.map((row) => `${text(row.sql)};`).join("\n"), "Sqlite");

  const tables = new Tables();
  const columnGroups = groupRows(rowsOf(results, "columns"), (row) => text(row.table_name)!);
  for (const group of columnGroups) {
    const name = text(group[0].table_name)!;
    const table = tables.get(null, name);
    const parsed = installed.get(name);
    for (const row of group) {
      const columnName = text(row.column_name)!;
      const parsedColumn = parsed?.columns.find((column) => column.name === columnName);
      const hidden = num(row.hidden);
      table.columns.push({
        name: columnName,
        field: null,
        type: nonEmpty(row.data_type),
        nullable: !bool(row.not_null),
        default: nonEmpty(row.default_value),
        // 2: virtual, 3: stored generated column.
        generated: hidden === 2 || hidden === 3 ? parsedColumn?.generated ?? null : null,
        autoIncrement: parsedColumn?.autoIncrement ?? false,
      });
    }
    const pk = group.filter((row) => num(row.pk) > 0).sort((a, b) => num(a.pk) - num(b.pk));
    if (pk.length) table.primaryKey = { name: parsed?.primaryKey?.name ?? null, columns: pk.map((row) => text(row.column_name)!) };
    if (parsed) {
      table.checks.push(...parsed.checks);
      table.unparsed.push(...parsed.unparsed);
    }
  }

  const fkGroups = groupRows(rowsOf(results, "foreignKeys"), (row) => `${text(row.table_name)}\u0000${text(row.id)}`);
  for (const group of fkGroups) {
    const table = tables.get(null, text(group[0].table_name)!);
    const rows = group.sort((a, b) => num(a.position) - num(b.position));
    const columns = rows.map((row) => text(row.column_name)!);
    const refColumns = rows.map((row) => nonEmpty(row.ref_column));
    const parsedKey = installed
      .get(table.name)
      ?.foreignKeys.find((key) => JSON.stringify(key.columns) === JSON.stringify(columns));
    table.foreignKeys.push({
      name: parsedKey?.name ?? null,
      columns,
      // A key naming no referenced columns refers to the primary key; the pragma leaves `to` empty.
      references: { schema: null, table: text(rows[0].ref_table) ?? "", columns: refColumns.every((c) => c !== null) ? (refColumns as string[]) : null },
      onDelete: action(rows[0].on_delete),
      onUpdate: action(rows[0].on_update),
    });
  }

  const indexGroups = groupRows(rowsOf(results, "indexes"), (row) => `${text(row.table_name)}\u0000${text(row.index_name)}`);
  for (const group of indexGroups) {
    const first = group[0];
    const table = tables.get(null, text(first.table_name)!);
    const origin = text(first.origin);
    const rows = group.sort((a, b) => num(a.position) - num(b.position));
    if (origin === "pk") continue;
    if (origin === "u") {
      // A UNIQUE constraint in CREATE TABLE (sqlite_autoindex_*): a key, not an index.
      table.uniques.push({ name: null, columns: rows.map((row) => text(row.column_name) ?? "") });
      continue;
    }
    const indexName = text(first.index_name);
    const parsed = installed.get(table.name)?.indexes.find((index) => index.name === indexName);
    table.indexes.push({
      name: indexName,
      unique: bool(first.is_unique),
      columns: rows.map((row, i) => {
        // cid -2: an expression, whose text only the CREATE INDEX statement has.
        const isExpression = num(row.cid) === -2;
        return {
          column: isExpression ? null : text(row.column_name),
          expression: isExpression ? parsed?.columns[i]?.expression ?? null : null,
          direction: bool(row.is_desc) ? ("DESC" as const) : null,
        };
      }),
      predicate: parsed?.predicate ?? null,
      method: null,
    });
  }

  const unavailable: SchemaMetadata.Unavailable[] = [];
  const views = catalogViews("sqlite", results, unavailable);
  return { dialect: "sqlite", tables: tables.list(), routines: null, views, unavailable };
}

export type NormalizeResult = { ok: true; catalog: SchemaMetadata.Catalog } | { ok: false; error: string };

/**
 * Turns the raw query results into a catalog. A failed required query makes the whole catalog
 * unverifiable; an optional one only marks its section unavailable.
 */
export function normalizeCatalog(dialect: SchemaMetadata.Dialect, results: QueryResults): NormalizeResult {
  for (const [name, query] of Object.entries(CATALOG_QUERIES[dialect])) {
    const error = query.required ? failed(results, name) : null;
    if (error) return { ok: false, error: `reading the ${name} catalog failed: ${error}` };
  }
  const catalog =
    dialect === "postgresql" ? postgresCatalog(results) : dialect === "mysql" ? mysqlCatalog(results) : sqliteCatalog(results);
  catalog.unavailable.unshift(...UNSUPPORTED[dialect]);
  return { ok: true, catalog };
}
