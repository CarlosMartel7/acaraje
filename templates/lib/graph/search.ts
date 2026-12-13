import { code, imp } from "ts-poet";

const sql = imp("sql@kysely");
const RawBuilder = imp("t:RawBuilder@kysely");
const GraphDefinition = imp("t:GraphDefinition@@/lib/graph/contract");
const databaseId = imp("databaseId@@/lib/graph/adapter");

export default function writeGraphSearch(dialect: Triggers.Dialect) {
  return code`
export function searchCondition(
  graph: ${GraphDefinition}, id: ${RawBuilder}<unknown>, title: ${RawBuilder}<unknown>, term: string, uuid = false,
) {
  const exact = ${databaseId}(term, graph.idKind);
  const terms = [];
  if (exact !== null) {
    if (!uuid) terms.push(${sql}\`\${id} = \${exact}\`);
    else if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(term)) {
      terms.push(${sql}\`\${id} = CAST(\${exact} AS uuid)\`);
    }
  }
  if (graph.searchTitle) {
    const pattern = "%" + term.toLowerCase().replace(/[!%_]/g, (character) => "!" + character) + "%";
    terms.push(${sql}\`LOWER(CAST(\${title} AS ${dialect === "mysql" ? "CHAR" : "TEXT"})) LIKE \${pattern} ESCAPE '!'\`);
  }
  return terms.length ? ${sql}\`(\${${sql}.join(terms, ${sql}\` OR \`)})\` : ${sql}\`1 = 0\`;
}
`;
}
