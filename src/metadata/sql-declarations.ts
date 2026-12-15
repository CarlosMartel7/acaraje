import type { SqlDatabaseType } from "../steps/sql-parser";
import { Token, identifierName, isWord, splitStatements, splitTopLevel, tokenize } from "./sql-text";

// The structured declarations of a schema.sql: each table's columns, keys, CHECK constraints,
// indexes and foreign keys, read from CREATE TABLE, CREATE INDEX and ALTER TABLE ... ADD. Lists
// keep the order the file declares them in, so composite keys keep their column order. A
// declaration that can't be interpreted is kept as written in the table's `unparsed` list instead
// of being guessed at.

type Table = SchemaMetadata.Table;

const ACTIONS: Record<string, SchemaMetadata.ReferentialAction> = {
  CASCADE: "CASCADE",
  RESTRICT: "RESTRICT",
  "NO ACTION": "NO ACTION",
  "SET NULL": "SET NULL",
  "SET DEFAULT": "SET DEFAULT",
};

// Words that end a column's type and start one of its constraints or options.
const COLUMN_CLAUSES = new Set([
  "CONSTRAINT",
  "NOT",
  "NULL",
  "DEFAULT",
  "PRIMARY",
  "UNIQUE",
  "REFERENCES",
  "CHECK",
  "GENERATED",
  "AS",
  "AUTO_INCREMENT",
  "AUTOINCREMENT",
  "IDENTITY",
  "COLLATE",
  "COMMENT",
  "ON",
  "CHARSET",
  "KEY",
  "INVISIBLE",
  "VISIBLE",
]);

const isClause = (token: Token | undefined) => token?.kind === "word" && COLUMN_CLAUSES.has(token.text.toUpperCase());

const sliceText = (text: string, from: Token, to: Token) => text.slice(from.start, to.end).trim();

const emptyTable = (schema: string | null, name: string): Table => ({
  schema,
  name,
  columns: [],
  primaryKey: null,
  uniques: [],
  checks: [],
  indexes: [],
  foreignKeys: [],
  unparsed: [],
});

// A possibly schema-qualified name starting at tokens[i]: [schema.]name.
function qualifiedName(tokens: Token[], i: number): { schema: string | null; name: string; next: number } | null {
  const first = identifierName(tokens[i]);
  if (first === null) return null;
  if (tokens[i + 1]?.kind === "symbol" && tokens[i + 1].text === "." && identifierName(tokens[i + 2]) !== null) {
    return { schema: first, name: identifierName(tokens[i + 2])!, next: i + 3 };
  }
  return { schema: null, name: first, next: i + 1 };
}

// The name the database gives the identifier at tokens[i]: PostgreSQL folds an unquoted one to
// lowercase (CREATE TABLE Customer creates customer) and keeps a quoted one exactly.
function databaseIdentifier(token: Token, dialect: SqlDatabaseType): string {
  const name = identifierName(token)!;
  return dialect === "PostgreSql" && token.kind === "word" ? name.toLowerCase() : name;
}

// ON DELETE / ON UPDATE actions, MATCH and DEFERRABLE clauses after REFERENCES ... starting at i.
function referentialActions(tokens: Token[], i: number) {
  let onDelete: SchemaMetadata.ReferentialAction | null = null;
  let onUpdate: SchemaMetadata.ReferentialAction | null = null;
  let recognized = true;
  while (i < tokens.length) {
    const token = tokens[i];
    if (isWord(token, "ON") && (isWord(tokens[i + 1], "DELETE") || isWord(tokens[i + 1], "UPDATE"))) {
      const which = tokens[i + 1].text.toUpperCase();
      const one = tokens[i + 2]?.text.toUpperCase() ?? "";
      const two = `${one} ${tokens[i + 3]?.text.toUpperCase() ?? ""}`;
      let action: SchemaMetadata.ReferentialAction | undefined;
      if (tokens[i + 2]?.kind === "word" && ACTIONS[two] && tokens[i + 3]?.kind === "word") {
        action = ACTIONS[two];
        i += 4;
      } else if (tokens[i + 2]?.kind === "word" && ACTIONS[one]) {
        action = ACTIONS[one];
        i += 3;
      } else {
        recognized = false;
        i += 2;
        continue;
      }
      // PostgreSQL 15: SET NULL (column, ...).
      if (tokens[i]?.kind === "group") i++;
      if (which === "DELETE") onDelete = action;
      else onUpdate = action;
    } else if (isWord(token, "MATCH")) {
      i += 2;
    } else if (isWord(token, "DEFERRABLE") || isWord(token, "IMMEDIATE") || isWord(token, "DEFERRED")) {
      i++;
    } else if (isWord(token, "NOT") && isWord(tokens[i + 1], "DEFERRABLE")) {
      i += 2;
    } else if (isWord(token, "INITIALLY")) {
      i++;
    } else {
      break;
    }
  }
  return { onDelete, onUpdate, recognized, next: i };
}

// REFERENCES [schema.]table [(columns)] [actions] starting at tokens[i] (the REFERENCES keyword).
function reference(tokens: Token[], i: number, name: string | null, columns: string[]) {
  const target = qualifiedName(tokens, i + 1);
  if (!target) return null;
  let next = target.next;
  let refColumns: string[] | null = null;
  const group = tokens[next];
  if (group?.kind === "group") {
    refColumns = identifierList(group.inner);
    next++;
  }
  const actions = referentialActions(tokens, next);
  const foreignKey: SchemaMetadata.ForeignKey = {
    name,
    columns,
    references: { schema: target.schema, table: target.name, columns: refColumns },
    onDelete: actions.onDelete,
    onUpdate: actions.onUpdate,
  };
  return { foreignKey, recognized: actions.recognized, next: actions.next };
}

function identifierList(text: string): string[] {
  return splitTopLevel(text, ",").map((part) => identifierName(tokenize(part)[0]) ?? part.trim());
}

// One element of an index's column list: a column (with an optional MySQL prefix length, sort
// direction, collation, NULLS ordering or operator class), or an expression.
function indexElement(text: string): SchemaMetadata.IndexColumn {
  const tokens = tokenize(text);
  let direction: SchemaMetadata.Direction | null = null;
  for (const token of tokens) {
    if (isWord(token, "ASC")) direction = "ASC";
    else if (isWord(token, "DESC")) direction = "DESC";
  }
  const first = tokens[0];
  const column = first?.kind === "ident" || first?.kind === "word" ? identifierName(first) : null;
  const rest = tokens.slice(1);
  const prefixLength = rest[0]?.kind === "group" && /^\s*\d+\s*$/.test(rest[0].inner);
  const options = (prefixLength ? rest.slice(1) : rest).every((token) => token.kind === "word" || token.kind === "ident");
  if (column !== null && options && !(rest[0]?.kind === "group" && !prefixLength)) {
    return { column, expression: null, direction };
  }
  // An expression: (lower(email)) is stored as lower(email).
  const directionless = tokens.filter((token) => !isWord(token, "ASC") && !isWord(token, "DESC"));
  const expressionText = directionless.length
    ? text.slice(directionless[0].start, directionless[directionless.length - 1].end).trim()
    : text.trim();
  const unwrapped =
    directionless.length === 1 && directionless[0].kind === "group" ? directionless[0].inner.trim() : expressionText;
  return { column: null, expression: unwrapped, direction };
}

function indexColumns(text: string): SchemaMetadata.IndexColumn[] {
  return splitTopLevel(text, ",").map(indexElement);
}

// Key columns must be plain columns; anything else can't be represented as a key.
function keyColumns(text: string): string[] | null {
  const elements = indexColumns(text);
  return elements.every((element) => element.column !== null) ? elements.map((element) => element.column!) : null;
}

// The index of the first group token at or after i, skipping a name and options such as
// USING BTREE before the column list.
function nextGroup(tokens: Token[], i: number): number {
  while (i < tokens.length && tokens[i].kind !== "group") i++;
  return i;
}

// The name given right after a constraint keyword (MySQL: UNIQUE KEY name (...), KEY name (...)).
function inlineName(tokens: Token[], from: number, groupAt: number): string | null {
  for (let i = from; i < groupAt; i++) {
    if (isWord(tokens[i], "USING")) return null;
    if (isWord(tokens[i], "KEY") || isWord(tokens[i], "INDEX")) continue;
    const name = identifierName(tokens[i]);
    if (name !== null) return name;
  }
  return null;
}

// A table constraint (in CREATE TABLE or after ALTER TABLE ... ADD). Returns false when the text
// isn't one this reader understands.
function applyTableConstraint(table: Table, text: string, dialect: SqlDatabaseType): boolean {
  const tokens = tokenize(text);
  let i = 0;
  let name: string | null = null;
  if (isWord(tokens[0], "CONSTRAINT")) {
    name = identifierName(tokens[1]);
    i = 2;
  }
  const head = tokens[i];

  if (isWord(head, "PRIMARY") && isWord(tokens[i + 1], "KEY")) {
    const at = nextGroup(tokens, i + 2);
    const group = tokens[at];
    const columns = group?.kind === "group" ? keyColumns(group.inner) : null;
    if (!columns) return false;
    table.primaryKey = { name, columns };
    if (dialect !== "Sqlite") {
      for (const column of table.columns) if (columns.includes(column.name)) column.nullable = false;
    }
    return true;
  }

  if (isWord(head, "UNIQUE")) {
    const at = nextGroup(tokens, i + 1);
    const group = tokens[at];
    const columns = group?.kind === "group" ? keyColumns(group.inner) : null;
    if (!columns) return false;
    table.uniques.push({ name: name ?? inlineName(tokens, i + 1, at), columns });
    return true;
  }

  if (isWord(head, "FOREIGN") && isWord(tokens[i + 1], "KEY")) {
    const at = nextGroup(tokens, i + 2);
    const group = tokens[at];
    if (group?.kind !== "group" || !isWord(tokens[at + 1], "REFERENCES")) return false;
    const parsed = reference(tokens, at + 1, name ?? inlineName(tokens, i + 2, at), identifierList(group.inner));
    if (!parsed || !parsed.recognized || parsed.next !== tokens.length) return false;
    table.foreignKeys.push(parsed.foreignKey);
    return true;
  }

  if (isWord(head, "CHECK") && tokens[i + 1]?.kind === "group") {
    table.checks.push({ name, column: null, expression: (tokens[i + 1] as { inner: string }).inner.trim() });
    return true;
  }

  const kind = head?.kind === "word" ? head.text.toUpperCase() : "";
  if (kind === "KEY" || kind === "INDEX" || kind === "FULLTEXT" || kind === "SPATIAL") {
    const at = nextGroup(tokens, i + 1);
    const group = tokens[at];
    if (group?.kind !== "group") return false;
    const usingAt = tokens.findIndex((token, index) => index > i && isWord(token, "USING"));
    const method =
      kind === "FULLTEXT" || kind === "SPATIAL" ? kind : usingAt !== -1 ? identifierName(tokens[usingAt + 1]) : null;
    table.indexes.push({ name: inlineName(tokens, i + 1, at), unique: false, columns: indexColumns(group.inner), predicate: null, method });
    return true;
  }

  return false;
}

const TABLE_CONSTRAINT_START = /^(CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK|KEY|INDEX|FULLTEXT|SPATIAL|EXCLUDE)$/i;

// Whether a CREATE TABLE element is a table constraint rather than a column definition. A column
// may be named like a keyword (`key TEXT`), so the shape after the keyword decides.
function isTableConstraint(tokens: Token[]): boolean {
  const head = tokens[0];
  if (head?.kind !== "word" || !TABLE_CONSTRAINT_START.test(head.text)) return false;
  const keyword = head.text.toUpperCase();
  if (keyword === "PRIMARY" || keyword === "FOREIGN") return isWord(tokens[1], "KEY");
  if (keyword === "CHECK") return tokens[1]?.kind === "group";
  if (keyword === "CONSTRAINT" || keyword === "EXCLUDE") return true;
  // UNIQUE / KEY / INDEX / FULLTEXT / SPATIAL: a column list follows, possibly after a name.
  return tokens.slice(1, 5).some((token) => token.kind === "group");
}

// A column definition: name, type, then its constraints in any order.
function applyColumn(table: Table, text: string, dialect: SqlDatabaseType): void {
  const tokens = tokenize(text);
  const name = identifierName(tokens[0]);
  if (name === null) {
    table.unparsed.push(text);
    return;
  }

  let i = 1;
  while (i < tokens.length && !isClause(tokens[i]) && !(isWord(tokens[i], "CHARACTER") && isWord(tokens[i + 1], "SET"))) i++;
  const type = i > 1 ? sliceText(text, tokens[1], tokens[i - 1]) : null;

  const column: SchemaMetadata.Column = {
    name,
    field: name,
    type,
    nullable: true,
    default: null,
    generated: null,
    autoIncrement: type !== null && /^(SMALL|BIG)?SERIAL\b/i.test(type),
  };
  table.columns.push(column);

  let constraintName: string | null = null;
  let understood = true;
  // A run of expression tokens (a DEFAULT or ON UPDATE value) ends at the next clause keyword.
  const expressionEnd = (from: number) => {
    let end = from + 1;
    while (end < tokens.length && !isClause(tokens[end])) end++;
    return end;
  };

  while (i < tokens.length) {
    const token = tokens[i];
    if (isWord(token, "CONSTRAINT")) {
      constraintName = identifierName(tokens[i + 1]);
      i += 2;
      continue;
    }
    if (isWord(token, "NOT") && isWord(tokens[i + 1], "NULL")) {
      column.nullable = false;
      i += 2;
    } else if (isWord(token, "NULL")) {
      column.nullable = true;
      i++;
    } else if (isWord(token, "DEFAULT") && tokens[i + 1]) {
      const end = expressionEnd(i + 1);
      column.default = sliceText(text, tokens[i + 1], tokens[end - 1]);
      i = end;
    } else if (isWord(token, "PRIMARY") && isWord(tokens[i + 1], "KEY")) {
      table.primaryKey = { name: constraintName, columns: [name] };
      if (dialect !== "Sqlite") column.nullable = false;
      i += 2;
      while (isWord(tokens[i], "ASC") || isWord(tokens[i], "DESC")) i++;
      if (isWord(tokens[i], "ON") && isWord(tokens[i + 1], "CONFLICT")) i += 3;
      if (isWord(tokens[i], "AUTOINCREMENT")) {
        column.autoIncrement = true;
        i++;
      }
    } else if (isWord(token, "UNIQUE")) {
      table.uniques.push({ name: constraintName, columns: [name] });
      i++;
      if (isWord(tokens[i], "KEY")) i++;
      if (isWord(tokens[i], "ON") && isWord(tokens[i + 1], "CONFLICT")) i += 3;
    } else if (isWord(token, "REFERENCES")) {
      const parsed = reference(tokens, i, constraintName, [name]);
      if (!parsed) {
        understood = false;
        i++;
      } else {
        table.foreignKeys.push(parsed.foreignKey);
        if (!parsed.recognized) understood = false;
        i = parsed.next;
      }
    } else if (isWord(token, "CHECK") && tokens[i + 1]?.kind === "group") {
      table.checks.push({ name: constraintName, column: name, expression: (tokens[i + 1] as { inner: string }).inner.trim() });
      i += 2;
    } else if (isWord(token, "GENERATED")) {
      // GENERATED ALWAYS AS (expr) [STORED|VIRTUAL] or GENERATED {ALWAYS|BY DEFAULT} AS IDENTITY [(...)].
      let j = i + 1;
      if (isWord(tokens[j], "ALWAYS")) j++;
      else if (isWord(tokens[j], "BY") && isWord(tokens[j + 1], "DEFAULT")) j += 2;
      if (!isWord(tokens[j], "AS")) {
        understood = false;
        i++;
        continue;
      }
      j++;
      if (isWord(tokens[j], "IDENTITY")) {
        column.autoIncrement = true;
        j++;
        if (tokens[j]?.kind === "group") j++;
      } else if (tokens[j]?.kind === "group") {
        column.generated = (tokens[j] as { inner: string }).inner.trim();
        j++;
        if (isWord(tokens[j], "STORED") || isWord(tokens[j], "VIRTUAL")) j++;
      } else {
        understood = false;
      }
      i = j;
    } else if (isWord(token, "AS") && tokens[i + 1]?.kind === "group") {
      column.generated = (tokens[i + 1] as { inner: string }).inner.trim();
      i += 2;
      if (isWord(tokens[i], "STORED") || isWord(tokens[i], "VIRTUAL") || isWord(tokens[i], "PERSISTENT")) i++;
    } else if (isWord(token, "AUTO_INCREMENT") || isWord(token, "AUTOINCREMENT") || isWord(token, "IDENTITY")) {
      column.autoIncrement = true;
      i++;
      if (tokens[i]?.kind === "group") i++;
    } else if (isWord(token, "COLLATE") || isWord(token, "COMMENT") || isWord(token, "CHARSET")) {
      i += 2;
    } else if (isWord(token, "CHARACTER") && isWord(tokens[i + 1], "SET")) {
      i += 3;
    } else if (isWord(token, "ON") && isWord(tokens[i + 1], "UPDATE") && tokens[i + 2]) {
      // MySQL: ON UPDATE CURRENT_TIMESTAMP.
      i = expressionEnd(i + 2);
    } else if (isWord(token, "INVISIBLE") || isWord(token, "VISIBLE")) {
      i++;
    } else {
      understood = false;
      i++;
    }
    constraintName = null;
  }

  if (!understood) table.unparsed.push(text);
}

// The declared table, keyed by its name as written (how the schema parser names its model and how
// ALTER TABLE and CREATE INDEX refer to it here), named as the database names it.
function createTable(tokens: Token[], dialect: SqlDatabaseType): { key: string; table: Table } | null {
  let i = 1;
  while (i < tokens.length && !isWord(tokens[i], "TABLE")) i++;
  i++;
  if (isWord(tokens[i], "IF") && isWord(tokens[i + 1], "NOT") && isWord(tokens[i + 2], "EXISTS")) i += 3;
  const name = qualifiedName(tokens, i);
  const body = name && tokens[name.next];
  if (!name || body?.kind !== "group") return null;

  const qualified = name.schema !== null;
  const table = emptyTable(
    qualified ? databaseIdentifier(tokens[i], dialect) : null,
    databaseIdentifier(tokens[qualified ? i + 2 : i], dialect),
  );
  const elements = splitTopLevel(body.inner, ",");
  // Columns first, so table-level keys can mark their columns.
  const constraints: string[] = [];
  for (const element of elements) {
    if (isTableConstraint(tokenize(element))) constraints.push(element);
    else applyColumn(table, element, dialect);
  }
  for (const constraint of constraints) {
    if (!applyTableConstraint(table, constraint, dialect)) table.unparsed.push(constraint);
  }
  return { key: name.name, table };
}

// CREATE [UNIQUE] [FULLTEXT|SPATIAL] INDEX [CONCURRENTLY] [IF NOT EXISTS] [name] [USING m]
//   ON [ONLY] table [USING method] (elements) [INCLUDE (...)] [WITH (...)] [WHERE predicate]
function createIndex(statement: string, tokens: Token[]): { table: string; index: SchemaMetadata.Index } | null {
  let i = 1;
  let unique = false;
  let method: string | null = null;
  while (i < tokens.length && !isWord(tokens[i], "INDEX")) {
    if (isWord(tokens[i], "UNIQUE")) unique = true;
    if (isWord(tokens[i], "FULLTEXT") || isWord(tokens[i], "SPATIAL")) method = tokens[i].text.toUpperCase();
    i++;
  }
  i++;
  if (isWord(tokens[i], "CONCURRENTLY")) i++;
  if (isWord(tokens[i], "IF") && isWord(tokens[i + 1], "NOT") && isWord(tokens[i + 2], "EXISTS")) i += 3;

  let name: string | null = null;
  if (!isWord(tokens[i], "ON")) {
    const parsed = qualifiedName(tokens, i);
    if (!parsed) return null;
    name = parsed.name;
    i = parsed.next;
  }
  if (isWord(tokens[i], "USING")) {
    method = identifierName(tokens[i + 1]);
    i += 2;
  }
  if (!isWord(tokens[i], "ON")) return null;
  i++;
  if (isWord(tokens[i], "ONLY")) i++;
  const table = qualifiedName(tokens, i);
  if (!table) return null;
  i = table.next;
  if (isWord(tokens[i], "USING")) {
    method = identifierName(tokens[i + 1]);
    i += 2;
  }
  const group = tokens[i];
  if (group?.kind !== "group") return null;

  const whereAt = tokens.findIndex((token, index) => index > i && isWord(token, "WHERE"));
  const predicate = whereAt !== -1 && tokens[whereAt + 1] ? statement.slice(tokens[whereAt + 1].start).trim() : null;
  return { table: table.name, index: { name, unique, columns: indexColumns(group.inner), predicate, method } };
}

// ALTER TABLE [ONLY] [IF EXISTS] table ADD [COLUMN] ..., ADD [CONSTRAINT name] ...
function alterTable(statement: string, tokens: Token[], tables: Map<string, Table>, dialect: SqlDatabaseType): void {
  let i = 2;
  if (isWord(tokens[i], "IF") && isWord(tokens[i + 1], "EXISTS")) i += 2;
  if (isWord(tokens[i], "ONLY")) i++;
  const name = qualifiedName(tokens, i);
  if (!name) return;
  const table = tables.get(name.name);
  if (!table || !tokens[name.next]) return;

  for (const action of splitTopLevel(statement.slice(tokens[name.next].start), ",")) {
    const actionTokens = tokenize(action);
    if (!isWord(actionTokens[0], "ADD")) {
      // Only additions are recorded; any other change is shown as written.
      table.unparsed.push(`ALTER TABLE ${name.name} ${action}`);
      continue;
    }
    let rest = action.slice(actionTokens[1]?.start ?? action.length).trim();
    const restTokens = tokenize(rest);
    if (isWord(restTokens[0], "COLUMN")) {
      rest = rest.slice(restTokens[1]?.start ?? rest.length).trim();
      applyColumn(table, rest, dialect);
    } else if (isTableConstraint(restTokens)) {
      if (!applyTableConstraint(table, rest, dialect)) table.unparsed.push(`ALTER TABLE ${name.name} ${action}`);
    } else {
      applyColumn(table, rest, dialect);
    }
  }
}

/**
 * The declared tables of a schema.sql, by table name (unqualified, as the parser names models).
 */
export function declareSqlTables(rawContent: string, dialect: SqlDatabaseType): Map<string, Table> {
  const tables = new Map<string, Table>();
  const statements = splitStatements(rawContent, { hashComments: dialect === "Mysql" });

  for (const statement of statements) {
    const tokens = tokenize(statement);
    if (!isWord(tokens[0], "CREATE") && !isWord(tokens[0], "ALTER")) continue;

    if (isWord(tokens[0], "ALTER")) {
      if (isWord(tokens[1], "TABLE")) alterTable(statement, tokens, tables, dialect);
      continue;
    }

    const headWords = tokens.slice(1, 6).map((token) => (token.kind === "word" ? token.text.toUpperCase() : ""));
    const tableAt = headWords.indexOf("TABLE");
    const indexAt = headWords.indexOf("INDEX");
    if (tableAt !== -1 && (indexAt === -1 || tableAt < indexAt)) {
      const created = createTable(tokens, dialect);
      if (created) tables.set(created.key, created.table);
    } else if (indexAt !== -1) {
      // An index whose table can't be identified has no table to be shown on.
      const parsed = createIndex(statement, tokens);
      if (parsed) tables.get(parsed.table)?.indexes.push(parsed.index);
    }
  }

  return tables;
}
