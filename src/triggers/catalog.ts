// Reads installed triggers from the database catalog, per dialect. The generated project runs
// CATALOG_QUERIES (scripts/acaraje-triggers.ts, through its own database client) and hands back
// the raw rows; normalizeCatalog() turns them into Triggers.Catalog here in the CLI.
//
// Inspection is read-only: each dialect has one fixed SELECT over catalog tables, so reading
// triggers never runs a trigger, a test write or any statement that changes the database.

export const TRIGGER_DIALECTS = ["postgresql", "mysql", "sqlite"] as const;

export const CATALOG_QUERIES: Record<Triggers.Dialect, string> = {
  // pg_trigger holds every trigger; tgisinternal ones implement foreign keys and are left out.
  postgresql: `SELECT t.tgname AS name,
       n.nspname AS schema_name,
       c.relname AS table_name,
       t.tgtype::int AS type_bits,
       t.tgenabled::text AS enabled,
       pg_catalog.pg_get_triggerdef(t.oid, true) AS definition,
       pg_catalog.obj_description(t.oid, 'pg_trigger') AS comment,
       fn.nspname AS function_schema,
       p.proname AS function_name,
       CASE WHEN p.oid IS NULL THEN NULL ELSE pg_catalog.pg_get_functiondef(p.oid) END AS function_definition
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
LEFT JOIN pg_catalog.pg_namespace fn ON fn.oid = p.pronamespace
WHERE NOT t.tgisinternal
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg\\_toast%'
ORDER BY n.nspname, c.relname, t.tgname`,

  mysql: `SELECT TRIGGER_NAME AS name,
       TRIGGER_SCHEMA AS schema_name,
       EVENT_OBJECT_TABLE AS table_name,
       ACTION_TIMING AS timing,
       EVENT_MANIPULATION AS event,
       ACTION_ORIENTATION AS orientation,
       ACTION_STATEMENT AS body
FROM information_schema.TRIGGERS
WHERE TRIGGER_SCHEMA = DATABASE()
ORDER BY EVENT_OBJECT_TABLE, TRIGGER_NAME`,

  sqlite: `SELECT name, tbl_name AS table_name, sql AS definition
FROM sqlite_master
WHERE type = 'trigger'
ORDER BY tbl_name, name`,
};

const CAPABILITIES: Record<Triggers.Dialect, string[]> = {
  postgresql: [
    "Triggers from every non-system schema are listed with their schema.",
    "Each trigger's function is shown with it; a function may also be used by other triggers.",
  ],
  mysql: [
    "MySQL lists only the triggers on tables this database user holds the TRIGGER privilege for, so others may exist.",
    "Definitions are rebuilt from the catalog's timing, event, table and body; ordering clauses (FOLLOWS, PRECEDES) aren't kept.",
  ],
  sqlite: [
    "SQLite keeps each trigger as its CREATE TRIGGER text; timing and events are read from that text.",
    "SQLite has no disabled triggers.",
  ],
};

// The marker Acarajé writes into the triggers it manages (in the trigger body, its function, or a
// COMMENT ON TRIGGER). A trigger's name alone never makes it managed.
const MANAGED_MARKER = /acaraje:managed-trigger\s+kind=([a-z][a-z0-9-]*)\s+version=([0-9]+)/;

export function managedTriggerMarker(kind: string, version: number): string {
  return `acaraje:managed-trigger kind=${kind} version=${version}`;
}

type Evidence = Extract<Triggers.Ownership, { managed: true }>["evidence"];

// The first source carrying the marker decides; sources are listed most explicit first.
function ownershipFrom(evidence: [Evidence, string | null][]): Triggers.Ownership {
  for (const [source, text] of evidence) {
    const match = text?.match(MANAGED_MARKER);
    if (match) return { managed: true, kind: match[1], version: Number(match[2]), evidence: source };
  }
  return { managed: false };
}

type Row = Record<string, unknown>;

function text(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  return null;
}

function nonEmpty(value: unknown): string | null {
  const result = text(value);
  return result && result.trim() !== "" ? result : null;
}

export function triggerId(schema: string | null, table: string, name: string): string {
  return [schema ?? "", table, name].map(encodeURIComponent).join("/");
}

function trigger(
  base: { name: string; schema: string | null; table: string },
  details: Omit<Triggers.InstalledTrigger, "id" | "name" | "schema" | "table" | "missing">,
): Triggers.InstalledTrigger {
  const missing: Triggers.MissingMetadata[] = [];
  if (details.timing === null) missing.push("timing");
  if (details.events.length === 0) missing.push("events");
  if (details.level === null) missing.push("level");
  if (details.definition === null) missing.push("definition");
  return { id: triggerId(base.schema, base.table, base.name), ...base, ...details, missing };
}

// --- PostgreSQL -----------------------------------------------------------------------------------

// pg_trigger.tgtype bits (src/include/catalog/pg_trigger.h).
const TG_ROW = 1 << 0;
const TG_BEFORE = 1 << 1;
const TG_INSERT = 1 << 2;
const TG_DELETE = 1 << 3;
const TG_UPDATE = 1 << 4;
const TG_TRUNCATE = 1 << 5;
const TG_INSTEAD = 1 << 6;

function postgresTrigger(row: Row, base: { name: string; schema: string | null; table: string }): Triggers.InstalledTrigger {
  const rawBits = nonEmpty(row.type_bits);
  const bits = rawBits === null ? NaN : Number(rawBits);
  const known = Number.isInteger(bits);
  const events: Triggers.Event[] = [];
  if (known) {
    if (bits & TG_INSERT) events.push("INSERT");
    if (bits & TG_UPDATE) events.push("UPDATE");
    if (bits & TG_DELETE) events.push("DELETE");
    if (bits & TG_TRUNCATE) events.push("TRUNCATE");
  }
  const enabled = text(row.enabled);
  const functionName = nonEmpty(row.function_name);
  const fn: Triggers.TriggerFunction | null = functionName
    ? { schema: nonEmpty(row.function_schema), name: functionName, definition: nonEmpty(row.function_definition) }
    : null;
  const definition = nonEmpty(row.definition);

  const result = trigger(base, {
    timing: !known ? null : bits & TG_INSTEAD ? "INSTEAD OF" : bits & TG_BEFORE ? "BEFORE" : "AFTER",
    events,
    level: !known ? null : bits & TG_ROW ? "ROW" : "STATEMENT",
    // "D" is disabled; "O", "R" and "A" fire (by session replication role).
    enabled: enabled === null ? null : enabled !== "D",
    definition,
    function: fn,
    ownership: ownershipFrom([
      ["comment", nonEmpty(row.comment)],
      ["function", fn?.definition ?? null],
    ]),
  });
  if (!fn || fn.definition === null) result.missing.push("function");
  return result;
}

// --- MySQL ----------------------------------------------------------------------------------------

const quoteMysql = (identifier: string) => "`" + identifier.replace(/`/g, "``") + "`";

function mysqlTrigger(row: Row, base: { name: string; schema: string | null; table: string }): Triggers.InstalledTrigger {
  const timing = text(row.timing)?.toUpperCase();
  const event = text(row.event)?.toUpperCase();
  const orientation = text(row.orientation)?.toUpperCase();
  const body = nonEmpty(row.body);

  const knownTiming = timing === "BEFORE" || timing === "AFTER" ? timing : null;
  const knownEvent = event === "INSERT" || event === "UPDATE" || event === "DELETE" ? event : null;
  const level = orientation === "ROW" ? "ROW" : orientation === "STATEMENT" ? "STATEMENT" : null;
  const definition =
    body && knownTiming && knownEvent
      ? `CREATE TRIGGER ${quoteMysql(base.name)} ${knownTiming} ${knownEvent} ON ${quoteMysql(base.table)} FOR EACH ROW ${body}`
      : null;

  return trigger(base, {
    timing: knownTiming,
    events: knownEvent ? [knownEvent] : [],
    level,
    enabled: null,
    definition,
    function: null,
    ownership: ownershipFrom([["definition", body]]),
  });
}

// --- SQLite ---------------------------------------------------------------------------------------

// The words of a CREATE TRIGGER statement up to its body: comments dropped, quoted identifiers
// unquoted, keywords uppercased.
function sqliteHeaderTokens(sql: string): { word: string; quoted: boolean }[] {
  const tokens: { word: string; quoted: boolean }[] = [];
  let i = 0;
  while (i < sql.length) {
    const rest = sql.slice(i);
    const ch = sql[i];
    if (/\s/.test(ch)) {
      i += 1;
    } else if (rest.startsWith("--")) {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? sql.length : end + 1;
    } else if (rest.startsWith("/*")) {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (ch === '"' || ch === "`" || ch === "[") {
      const close = ch === "[" ? "]" : ch;
      let j = i + 1;
      let word = "";
      while (j < sql.length) {
        if (sql[j] === close) {
          if (close !== "]" && sql[j + 1] === close) {
            word += close;
            j += 2;
            continue;
          }
          break;
        }
        word += sql[j];
        j += 1;
      }
      tokens.push({ word, quoted: true });
      i = j + 1;
    } else if (/[A-Za-z_]/.test(ch)) {
      const match = rest.match(/^[A-Za-z_][A-Za-z0-9_$]*/)!;
      tokens.push({ word: match[0].toUpperCase(), quoted: false });
      if (match[0].toUpperCase() === "BEGIN") break;
      i += match[0].length;
    } else {
      tokens.push({ word: ch, quoted: false });
      i += 1;
    }
  }
  return tokens;
}

// Timing and event from `CREATE [TEMP] TRIGGER [IF NOT EXISTS] [schema.]name [BEFORE|AFTER|INSTEAD
// OF] DELETE|INSERT|UPDATE [OF ...] ON table`. SQLite fires a trigger with no timing BEFORE.
export function parseSqliteTriggerHeader(sql: string): { timing: Triggers.Timing; event: Triggers.Event } | null {
  const tokens = sqliteHeaderTokens(sql);
  const keyword = (index: number, ...words: string[]) => {
    const token = tokens[index];
    return token !== undefined && !token.quoted && words.includes(token.word);
  };
  let i = 0;
  if (!keyword(i++, "CREATE")) return null;
  if (keyword(i, "TEMP", "TEMPORARY")) i += 1;
  if (!keyword(i++, "TRIGGER")) return null;
  if (keyword(i, "IF") && keyword(i + 1, "NOT") && keyword(i + 2, "EXISTS")) i += 3;
  if (tokens[i] === undefined) return null;
  i += 1;
  if (tokens[i]?.word === "." && !tokens[i].quoted) i += 2;

  let timing: Triggers.Timing = "BEFORE";
  if (keyword(i, "BEFORE", "AFTER")) {
    timing = tokens[i].word as Triggers.Timing;
    i += 1;
  } else if (keyword(i, "INSTEAD") && keyword(i + 1, "OF")) {
    timing = "INSTEAD OF";
    i += 2;
  }
  if (!keyword(i, "DELETE", "INSERT", "UPDATE")) return null;
  const event = tokens[i].word as Triggers.Event;
  // The table follows ON, after any `OF column, ...` list.
  for (let j = i + 1; j < tokens.length; j += 1) {
    if (keyword(j, "ON")) return { timing, event };
  }
  return null;
}

function sqliteTrigger(row: Row, base: { name: string; schema: string | null; table: string }): Triggers.InstalledTrigger {
  const definition = nonEmpty(row.definition);
  const header = definition ? parseSqliteTriggerHeader(definition) : null;
  return trigger(base, {
    timing: header?.timing ?? null,
    events: header ? [header.event] : [],
    // SQLite only has row-level triggers.
    level: "ROW",
    enabled: null,
    definition,
    function: null,
    ownership: ownershipFrom([["definition", definition]]),
  });
}

// --- Catalog --------------------------------------------------------------------------------------

const READERS: Record<Triggers.Dialect, (row: Row, base: { name: string; schema: string | null; table: string }) => Triggers.InstalledTrigger> = {
  postgresql: postgresTrigger,
  mysql: mysqlTrigger,
  sqlite: sqliteTrigger,
};

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// A row with a name and a table is kept, whatever else is missing; one without either can't be
// shown as a trigger and is only counted.
export function normalizeCatalog(dialect: Triggers.Dialect, rows: unknown[]): Triggers.Catalog {
  const triggers: Triggers.InstalledTrigger[] = [];
  let unidentified = 0;
  for (const raw of rows) {
    const row = raw && typeof raw === "object" ? (raw as Row) : {};
    const name = nonEmpty(row.name);
    const table = nonEmpty(row.table_name);
    if (!name || !table) {
      unidentified += 1;
      continue;
    }
    triggers.push(READERS[dialect](row, { name, schema: nonEmpty(row.schema_name), table }));
  }
  triggers.sort(
    (a, b) => compare(a.schema ?? "", b.schema ?? "") || compare(a.table, b.table) || compare(a.name, b.name),
  );
  return { dialect, triggers, capabilities: CAPABILITIES[dialect], unidentified };
}

export function isTriggerDialect(value: unknown): value is Triggers.Dialect {
  return (TRIGGER_DIALECTS as readonly unknown[]).includes(value);
}
