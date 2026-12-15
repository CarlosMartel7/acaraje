import { code, imp } from "ts-poet";

const sql = imp("sql@kysely");
const RawBuilder = imp("t:RawBuilder@kysely");
const DialRows = imp("t:DialRows@@/lib/graph/adapter");

export default function writeGraphDisplay(dialect: Triggers.Dialect) {
  return code`
const DISPLAY_LIMIT = 500;
function asText(column: ${RawBuilder}<unknown>) {
  return ${sql}\`CAST(\${column} AS ${dialect === "mysql" ? "CHAR" : "TEXT"})\`;
}

function exactText(value: ${RawBuilder}<unknown>) {
  return ${sql}\`${dialect === "mysql" ? "CAST(${value} AS BINARY)" : dialect === "postgresql" ? '${value} COLLATE "C"' : "${value} COLLATE BINARY"}\`;
}

/** Allow one extra character so the formatter can distinguish a full label from an excerpt. */
export function displayExcerpt(column: ${RawBuilder}<unknown>) {
  return ${sql}\`SUBSTR(\${asText(column)}, 1, \${${sql}.lit(DISPLAY_LIMIT + 1)})\`;
}

// Identify each sector by its first record in the formation. Rank on the full
// category, while sending only its excerpt and the representative's ID.
export function overviewQuery(table: string[], id: string, title: string, category: string, level: string,
  membership: ${RawBuilder}<unknown>, selection: ${DialRows}) {
  const ident = ${sql}.id;
  const col = (name: string) => ident("node", name);
  const label = ${sql}\`COALESCE(TRIM(\${asText(col(category))}), '')\`;
  const point = asText(col(id));
  // MySQL can sort large text values by prefix. Hash the full value into a fixed-width partition key.
  const bucket = ${sql}\`${dialect === "mysql" ? "SHA2(${label}, 256)" : "${exactText(label)}"}\`;
  const sectorOrder = ${sql}\`PARTITION BY \${bucket} ORDER BY \${col(id)}\`;
  const ranked = ${sql}\`SELECT \${col(id)} AS id, \${point} AS point_key,
    FIRST_VALUE(\${point}) OVER (\${sectorOrder}) AS sector_key,
    ROW_NUMBER() OVER (\${sectorOrder}) AS sector_rank,
    \${displayExcerpt(col(title))} AS title, \${displayExcerpt(label)} AS category,
    \${displayExcerpt(col(level))} AS level
    FROM \${ident(...table)} AS node WHERE \${membership}\`;
  const rows = ${sql}<Record<string, unknown>>\`SELECT id, sector_key, title, category, level FROM (\${ranked}) AS ranked\`;
  if ("ids" in selection) {
    return ${sql}<Record<string, unknown>>\`\${rows} WHERE \${exactText(ident("point_key"))} IN (\${${sql}.join(selection.ids)})\`;
  }
  const priority = selection.sector === undefined ? ${sql}\`\` :
    ${sql}\`CASE WHEN sector_rank = 1 THEN 0 WHEN \${exactText(ident("sector_key"))} = \${selection.sector} THEN 1 ELSE 2 END,\`;
  return ${sql}<Record<string, unknown>>\`\${rows} ORDER BY \${priority} sector_rank, id LIMIT \${selection.limit}\`;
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
