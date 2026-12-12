import { code } from "ts-poet";

// Written to lib/triggers/sql.ts: the little SQL understanding trigger proposals need, per dialect.
// It tokenizes (comments, strings, quoted identifiers, PostgreSQL dollar quotes), splits statements
// (keeping BEGIN ... END bodies whole), reads the identity a CREATE TRIGGER or CREATE FUNCTION
// statement declares, and quotes identifiers. It never runs SQL.
//
// Character classes are tested by code point rather than with regular expressions, so this module
// survives being written through a template literal unchanged.
const writeTriggerSql = () => code`
export type SqlToken = {
  /** Identifier text without its quotes; keywords uppercased. */
  value: string;
  kind: "word" | "quoted" | "string" | "dollar" | "symbol";
  start: number;
  end: number;
};

const isSpace = (c: string) => c === " " || c === "\\t" || c === "\\n" || c === "\\r" || c === "\\f";
const isWordStart = (c: string) => (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || c === "_";
const isWordPart = (c: string) => isWordStart(c) || (c >= "0" && c <= "9") || c === "$";

/** Reads a quoted run starting at \`start\` (an opening quote); a doubled closing quote is literal. */
function quoted(sql: string, start: number, close: string, backslashEscapes: boolean): { value: string; end: number } {
  let value = "";
  let i = start + 1;
  while (i < sql.length) {
    const c = sql[i];
    if (backslashEscapes && c === "\\\\" && i + 1 < sql.length) {
      value += sql[i + 1];
      i += 2;
      continue;
    }
    if (c === close) {
      if (close !== "]" && sql[i + 1] === close) {
        value += close;
        i += 2;
        continue;
      }
      return { value, end: i + 1 };
    }
    value += c;
    i += 1;
  }
  return { value, end: sql.length };
}

export function tokenize(sql: string, dialect: Triggers.Dialect): SqlToken[] {
  const tokens: SqlToken[] = [];
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (isSpace(c)) {
      i += 1;
    } else if ((c === "-" && next === "-") || (c === "#" && dialect === "mysql")) {
      const end = sql.indexOf("\\n", i);
      i = end === -1 ? sql.length : end + 1;
    } else if (c === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (c === "'") {
      const run = quoted(sql, i, "'", dialect === "mysql");
      tokens.push({ value: run.value, kind: "string", start: i, end: run.end });
      i = run.end;
    } else if (c === '"' || c === "\`" || (c === "[" && dialect === "sqlite")) {
      const run = quoted(sql, i, c === "[" ? "]" : c, false);
      tokens.push({ value: run.value, kind: "quoted", start: i, end: run.end });
      i = run.end;
    } else if (c === "$" && dialect === "postgresql" && dollarTag(sql, i) !== null) {
      const tag = dollarTag(sql, i)!;
      const close = sql.indexOf(tag, i + tag.length);
      const end = close === -1 ? sql.length : close + tag.length;
      tokens.push({ value: sql.slice(i + tag.length, close === -1 ? sql.length : close), kind: "dollar", start: i, end });
      i = end;
    } else if (isWordStart(c)) {
      let j = i + 1;
      while (j < sql.length && isWordPart(sql[j])) j += 1;
      tokens.push({ value: sql.slice(i, j).toUpperCase(), kind: "word", start: i, end: j });
      i = j;
    } else {
      tokens.push({ value: c, kind: "symbol", start: i, end: i + 1 });
      i += 1;
    }
  }
  return tokens;
}

/** "$tag$" (or "$$") opening a PostgreSQL dollar-quoted string at \`start\`, or null. */
function dollarTag(sql: string, start: number): string | null {
  let j = start + 1;
  if (j < sql.length && isWordStart(sql[j])) {
    j += 1;
    while (j < sql.length && isWordPart(sql[j]) && sql[j] !== "$") j += 1;
  }
  return sql[j] === "$" ? sql.slice(start, j + 1) : null;
}

const isWord = (token: SqlToken | undefined, ...words: string[]) => token?.kind === "word" && words.includes(token.value);

// Words after END that close a MySQL block opened without BEGIN (END IF, END LOOP...), which the
// depth below never counted. END CASE closes a CASE, which it did count.
const UNCOUNTED_BLOCKS = ["IF", "LOOP", "WHILE", "REPEAT"];

/**
 * The statements in \`sql\`, split on semicolons outside strings, comments, dollar quotes and
 * BEGIN ... END (or CASE ... END) bodies. Empty statements are dropped.
 */
export function splitStatements(sql: string, dialect: Triggers.Dialect): string[] {
  const tokens = tokenize(sql, dialect);
  const statements: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (isWord(token, "BEGIN", "CASE")) {
      depth += 1;
    } else if (isWord(token, "END")) {
      const following = tokens[i + 1];
      if (isWord(following, ...UNCOUNTED_BLOCKS)) {
        i += 1;
      } else {
        if (isWord(following, "CASE")) i += 1;
        depth = Math.max(0, depth - 1);
      }
    } else if (token.kind === "symbol" && token.value === ";" && depth === 0) {
      const statement = sql.slice(start, token.start).trim();
      if (statement && tokenize(statement, dialect).length > 0) statements.push(statement);
      start = token.end;
    }
  }
  const rest = sql.slice(start).trim();
  if (rest && tokenize(rest, dialect).length > 0) statements.push(rest);
  return statements;
}

export type QualifiedName = { schema: string | null; name: string };

function isName(token: SqlToken | undefined): boolean {
  return token !== undefined && (token.kind === "word" || token.kind === "quoted");
}

/** A name as written (\`name\` or \`schema.name\`) starting at token \`i\`, as stored (identifier case kept). */
function qualifiedName(sql: string, tokens: SqlToken[], i: number, dialect: Triggers.Dialect): { name: QualifiedName; next: number } | null {
  const first = tokens[i];
  if (!isName(first)) return null;
  const text = (token: SqlToken) => (token.kind === "quoted" ? token.value : storedCase(sql.slice(token.start, token.end), dialect));
  if (tokens[i + 1]?.value === "." && isName(tokens[i + 2])) {
    return { name: { schema: text(first), name: text(tokens[i + 2]) }, next: i + 3 };
  }
  return { name: { schema: null, name: text(first) }, next: i + 1 };
}

/** PostgreSQL folds unquoted identifiers to lower case; MySQL and SQLite keep them as written. */
function storedCase(identifier: string, dialect: Triggers.Dialect): string {
  return dialect === "postgresql" ? identifier.toLowerCase() : identifier;
}

export type CreateTrigger = { trigger: QualifiedName; table: QualifiedName; function: QualifiedName | null };

/**
 * The identity a single CREATE TRIGGER statement declares: its name, its table and, on PostgreSQL,
 * the function it executes. null when \`sql\` isn't one.
 */
export function parseCreateTrigger(sql: string, dialect: Triggers.Dialect): CreateTrigger | null {
  const tokens = tokenize(sql, dialect);
  if (!isWord(tokens[0], "CREATE")) return null;
  // Everything between CREATE and TRIGGER is a modifier: OR REPLACE, CONSTRAINT, TEMP, DEFINER = ...
  const triggerAt = tokens.findIndex((token, index) => index > 0 && isWord(token, "TRIGGER"));
  if (triggerAt === -1 || tokens.slice(1, triggerAt).some((token) => isWord(token, "FUNCTION", "PROCEDURE", "TABLE", "VIEW", "INDEX"))) return null;
  let i = triggerAt + 1;
  if (isWord(tokens[i], "IF") && isWord(tokens[i + 1], "NOT") && isWord(tokens[i + 2], "EXISTS")) i += 3;
  const trigger = qualifiedName(sql, tokens, i, dialect);
  if (!trigger) return null;

  const onAt = tokens.findIndex((token, index) => index >= trigger.next && isWord(token, "ON"));
  if (onAt === -1) return null;
  const table = qualifiedName(sql, tokens, onAt + 1, dialect);
  if (!table) return null;

  let fn: QualifiedName | null = null;
  if (dialect === "postgresql") {
    const executeAt = tokens.findIndex((token, index) => index > table.next && isWord(token, "EXECUTE"));
    if (executeAt === -1 || !isWord(tokens[executeAt + 1], "FUNCTION", "PROCEDURE")) return null;
    fn = qualifiedName(sql, tokens, executeAt + 2, dialect)?.name ?? null;
    if (!fn) return null;
  }
  return { trigger: trigger.name, table: table.name, function: fn };
}

/** The function a PostgreSQL CREATE [OR REPLACE] FUNCTION statement declares, if it RETURNS trigger. */
export function parseCreateFunction(sql: string): { function: QualifiedName; returnsTrigger: boolean } | null {
  const tokens = tokenize(sql, "postgresql");
  if (!isWord(tokens[0], "CREATE")) return null;
  let i = 1;
  if (isWord(tokens[i], "OR") && isWord(tokens[i + 1], "REPLACE")) i += 2;
  if (!isWord(tokens[i], "FUNCTION")) return null;
  const fn = qualifiedName(sql, tokens, i + 1, "postgresql");
  if (!fn) return null;
  let depth = 0;
  for (let j = fn.next; j < tokens.length; j += 1) {
    const token = tokens[j];
    if (token.value === "(" && token.kind === "symbol") depth += 1;
    else if (token.value === ")" && token.kind === "symbol") depth -= 1;
    else if (depth === 0 && isWord(token, "RETURNS")) return { function: fn.name, returnsTrigger: isWord(tokens[j + 1], "TRIGGER") };
  }
  return { function: fn.name, returnsTrigger: false };
}

export function quoteIdentifier(name: string, dialect: Triggers.Dialect): string {
  if (dialect === "mysql") return "\`" + name.split("\`").join("\`\`") + "\`";
  return '"' + name.split('"').join('""') + '"';
}

export function qualify({ schema, name }: QualifiedName, dialect: Triggers.Dialect): string {
  return (schema ? quoteIdentifier(schema, dialect) + "." : "") + quoteIdentifier(name, dialect);
}
`;

export default writeTriggerSql;
