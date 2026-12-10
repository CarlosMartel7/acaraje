// Small, quote-aware helpers for reading SQL DDL text: removing comments, splitting statements
// and lists at the top level, and breaking a clause into tokens. Quoted strings, quoted
// identifiers and PostgreSQL dollar-quoted bodies are always kept whole, so a comma, a semicolon
// or a parenthesis inside them never splits anything.

export type Token =
  // A bare word: a keyword or an unquoted identifier.
  | { kind: "word"; text: string; start: number; end: number }
  // A quoted identifier ("x", `x` or [x]); `value` is its name without quotes.
  | { kind: "ident"; text: string; value: string; start: number; end: number }
  | { kind: "string"; text: string; start: number; end: number }
  | { kind: "number"; text: string; start: number; end: number }
  // A balanced parenthesized group; `inner` is the text between the parentheses.
  | { kind: "group"; text: string; inner: string; start: number; end: number }
  | { kind: "symbol"; text: string; start: number; end: number };

const IDENT_CLOSE: Record<string, string> = { '"': '"', "`": "`", "[": "]" };

// The end (exclusive) of a quoted run starting at `start`, honoring doubled quotes and, for
// single-quoted strings, backslash escapes (MySQL).
function quotedEnd(text: string, start: number): number {
  const open = text[start];
  const close = IDENT_CLOSE[open] ?? open;
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (open === "'" && ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === close) {
      if (close !== "]" && text[i + 1] === close) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return text.length;
}

// The end (exclusive) of a $tag$...$tag$ body starting at `start`, or -1 when `start` doesn't open one.
function dollarEnd(text: string, start: number): number {
  const tag = /^\$[A-Za-z_]*\$/.exec(text.slice(start));
  if (!tag) return -1;
  const close = text.indexOf(tag[0], start + tag[0].length);
  return close === -1 ? text.length : close + tag[0].length;
}

// The end of whatever quoted run starts at `i`, or -1 when none does.
function skipQuoted(text: string, i: number): number {
  const ch = text[i];
  if (ch === "'" || ch === '"' || ch === "`" || ch === "[") return quotedEnd(text, i);
  if (ch === "$") return dollarEnd(text, i);
  return -1;
}

/**
 * Removes `-- line` and block comments, keeping quoted text intact. `#` starts a comment only in
 * MySQL (PostgreSQL uses it in operators such as #>>), so it is honored only when asked.
 */
export function stripSqlComments(text: string, { hashComments = false }: { hashComments?: boolean } = {}): string {
  let result = "";
  let i = 0;
  while (i < text.length) {
    const quoted = skipQuoted(text, i);
    if (quoted !== -1) {
      result += text.slice(i, quoted);
      i = quoted;
      continue;
    }
    if (text.startsWith("--", i) || (hashComments && text[i] === "#")) {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
      continue;
    }
    if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
      result += " ";
      continue;
    }
    result += text[i];
    i++;
  }
  return result;
}

/** Splits text at every top-level occurrence of `separator` (outside quotes and parentheses). */
export function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const quoted = skipQuoted(text, i);
    if (quoted !== -1) {
      i = quoted;
      continue;
    }
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** The statements of a SQL file, comments removed. */
export function splitStatements(text: string, options: { hashComments?: boolean } = {}): string[] {
  return splitTopLevel(stripSqlComments(text, options), ";");
}

/** The end (exclusive) of the parenthesized group opening at `start`. */
export function groupEnd(text: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < text.length) {
    const quoted = skipQuoted(text, i);
    if (quoted !== -1) {
      i = quoted;
      continue;
    }
    if (text[i] === "(") depth++;
    else if (text[i] === ")") {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return text.length;
}

export function unquoteIdentifier(text: string): string {
  const open = text[0];
  const close = IDENT_CLOSE[open];
  if (!close || text[text.length - 1] !== close) return text;
  const inner = text.slice(1, -1);
  return close === "]" ? inner : inner.split(close + close).join(close);
}

/** Breaks a clause into tokens; whitespace separates tokens and is dropped. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const start = i;
    if (ch === '"' || ch === "`" || ch === "[") {
      const end = quotedEnd(text, i);
      const raw = text.slice(start, end);
      tokens.push({ kind: "ident", text: raw, value: unquoteIdentifier(raw), start, end });
      i = end;
    } else if (ch === "'") {
      const end = quotedEnd(text, i);
      tokens.push({ kind: "string", text: text.slice(start, end), start, end });
      i = end;
    } else if (ch === "$" && dollarEnd(text, i) !== -1) {
      const end = dollarEnd(text, i);
      tokens.push({ kind: "string", text: text.slice(start, end), start, end });
      i = end;
    } else if (ch === "(") {
      const end = groupEnd(text, i);
      const raw = text.slice(start, end);
      tokens.push({ kind: "group", text: raw, inner: raw.slice(1, raw.endsWith(")") ? -1 : undefined), start, end });
      i = end;
    } else if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(text[i + 1] ?? ""))) {
      const match = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(text.slice(i))!;
      tokens.push({ kind: "number", text: match[0], start, end: i + match[0].length });
      i += match[0].length;
    } else if (/[A-Za-z_\u0080-￿]/.test(ch)) {
      const match = /^[A-Za-z0-9_$\u0080-￿]+/.exec(text.slice(i))!;
      tokens.push({ kind: "word", text: match[0], start, end: i + match[0].length });
      i += match[0].length;
    } else {
      // Operators such as :: and <= stay one symbol.
      const match = /^(::|<=|>=|<>|!=|\|\||->>|->)/.exec(text.slice(i));
      const raw = match ? match[0] : ch;
      tokens.push({ kind: "symbol", text: raw, start, end: i + raw.length });
      i += raw.length;
    }
  }
  return tokens;
}

/** Whether the token is the bare keyword `keyword` (case-insensitive). */
export function isWord(token: Token | undefined, keyword: string): boolean {
  return token?.kind === "word" && token.text.toUpperCase() === keyword;
}

/** An identifier's name: unquoted for a quoted identifier, as written for a bare word. */
export function identifierName(token: Token | undefined): string | null {
  if (!token) return null;
  if (token.kind === "ident") return token.value;
  if (token.kind === "word") return token.text;
  return null;
}
