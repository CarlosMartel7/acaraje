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

// Rank within the authorized formation first. Keep a representative from each
// sector, then prefer additional records from the focused sector.
export function overviewQuery(table: string[], id: string, title: string, category: string, level: string,
  membership: ${RawBuilder}<unknown>, limit: number, sector?: string) {
  const ident = ${sql}.id;
  const col = (name: string) => ident("node", name);
  const bucket = ${sql}\`COALESCE(TRIM(\${displayExcerpt(col(category))}), '')\`;
  const rank = ${sql}\`ROW_NUMBER() OVER (PARTITION BY \${bucket} ORDER BY \${col(id)})\`;
  const priority = sector === undefined ? ${sql}\`\` :
    ${sql}\`CASE WHEN \${rank} = 1 THEN 0 WHEN \${bucket} = \${sector} THEN 1 ELSE 2 END,\`;
  return ${sql}<Record<string, unknown>>\`SELECT \${col(id)} AS \${ident("id")},
    \${displayExcerpt(col(title))} AS \${ident("title")}, \${bucket} AS \${ident("category")},
    \${displayExcerpt(col(level))} AS \${ident("level")}
    FROM \${ident(...table)} AS \${ident("node")} WHERE \${membership}
    ORDER BY \${priority} \${rank}, \${col(id)} LIMIT \${limit}\`;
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
