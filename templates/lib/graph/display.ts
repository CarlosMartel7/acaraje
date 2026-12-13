import { code, imp } from "ts-poet";

const sql = imp("sql@kysely");
const RawBuilder = imp("t:RawBuilder@kysely");

export default function writeGraphDisplay(dialect: Triggers.Dialect) {
  return code`
const DISPLAY_LIMIT = 500;

/** Allow one extra character so the formatter can distinguish a full label from an excerpt. */
export function displayExcerpt(column: ${RawBuilder}<unknown>) {
  return ${sql}\`SUBSTR(CAST(\${column} AS ${dialect === "mysql" ? "CHAR" : "TEXT"}), 1, \${${sql}.lit(DISPLAY_LIMIT + 1)})\`;
}

export function displayText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = value instanceof Date ? value.toISOString() : String(value);
  if (text.length <= DISPLAY_LIMIT) return text;
  const characters = Array.from(text);
  return characters.length <= DISPLAY_LIMIT ? text : characters.slice(0, DISPLAY_LIMIT - 1).join("") + "…";
}
`;
}
