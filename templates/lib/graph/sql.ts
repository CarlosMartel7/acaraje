import { code, imp } from "ts-poet";

const db = imp("db@@/lib/db");
const sql = imp("sql@kysely");
const Adapter = imp("t:Adapter@@/lib/graph/adapter");
const Row = imp("t:Row@@/lib/graph/adapter");
const Related = imp("t:Related@@/lib/graph/adapter");
const Scope = imp("t:Scope@@/lib/graph/adapter");
const GraphDefinition = imp("t:GraphDefinition@@/lib/graph/contract");
const Relation = imp("t:Relation@@/lib/graph/contract");
const Pair = imp("t:Pair@@/lib/graph/contract");
const searchCondition = imp("searchCondition@@/lib/graph/search");
const overviewQuery = imp("overviewQuery@@/lib/graph/display");
const displayExcerpt = imp("displayExcerpt@@/lib/graph/display");
type Dialect = "postgresql" | "mysql" | "sqlite";

export default function writeSqlGraph(dialect: Dialect) {
  return code`
const ident = ${sql}.id;
const equals = (left: string, right: string, pairs: ${Pair}[]) =>
  ${sql}.join(pairs.map((pair) => ${sql}\`\${ident(left, pair.from)} = \${ident(right, pair.to)}\`), ${sql}\` AND \`);

function relationTables(relation: ${Relation}, base: string, related: string, join: string, reverse = false) {
  if (relation.kind === "prisma") throw new Error("Expected a SQL graph relationship.");
  const relationTable = ${sql}\`\${ident(relation.target)} AS \${ident(related)}\`;
  if (relation.kind === "sql") {
    const condition = reverse ? equals(related, base, relation.pairs) : equals(base, related, relation.pairs);
    return ${sql}\`JOIN \${relationTable} ON \${condition}\`;
  }
  const [from, to] = reverse ? [relation.targetPairs, relation.sourcePairs] : [relation.sourcePairs, relation.targetPairs];
  return ${sql}\`JOIN \${ident(relation.table)} AS \${ident(join)} ON \${equals(join, base, from)}
    JOIN \${relationTable} ON \${equals(join, related, to)}\`;
}

function membership(graph: ${GraphDefinition}, scope: ${Scope}, alias: string) {
  if (scope.group === undefined || !graph.group) return ${sql}\`1 = 1\`;
  const members = relationTables(graph.group.relation, "member", "grp", "membership");
  const exists = ${sql}\`EXISTS (SELECT 1 FROM \${ident(graph.model)} AS \${ident("member")} \${members}
    WHERE \${ident("member", "id")} = \${ident(alias, "id")} AND \${ident("grp", "id")} = \${scope.group})\`;
  return scope.outside ? ${sql}\`NOT \${exists}\` : exists;
}

function columns(alias: string, fields: string[], text: string[]) {
  return ${sql}.join([...new Set(fields)].map((field) => {
    const column = ident(alias, field);
    return field !== "id" && text.includes(field) ? ${sql}\`\${${displayExcerpt}(column)} AS \${ident(field)}\` : column;
  }));
}

export const graphAdapter: ${Adapter} = {
  async overview(graph, scope, limit, sector) {
    if (!graph.dial?.enabled) throw new Error("Dial is disabled");
    const query = ${overviewQuery}([graph.model], "id", graph.node.titleField, graph.dial.categoryField,
      graph.dial.levelField, membership(graph, scope, "node"), limit, sector);
    return (await query.execute(${db})).rows;
  },

  async list(graph, fields, scope, limit, search, id) {
    const filters = [membership(graph, scope, "node")];
    if (id !== undefined) filters.push(${sql}\`\${ident("node", "id")} = \${id}\`);
    if (search) filters.push(${searchCondition}(graph, ident("node", "id"), ident("node", graph.node.titleField), search));
    const { rows } = await ${sql}<${Row}>\`SELECT \${columns("node", fields, graph.textFields)} FROM \${ident(graph.model)} AS \${ident("node")}
      WHERE \${${sql}.join(filters, ${sql}\` AND \`)} ORDER BY \${ident("node", "id")} LIMIT \${limit}\`.execute(${db});
    return rows;
  },

  async groups(graph, limit, id) {
    if (!graph.group) return [];
    const fields = [...new Set(["id", graph.group.labelField])];
    const filter = id === undefined ? ${sql}\`1 = 1\` : ${sql}\`\${ident("grp", "id")} = \${id}\`;
    const text = graph.group.textLabel ? [graph.group.labelField] : [];
    const { rows } = await ${sql}<${Row}>\`SELECT \${columns("grp", fields, text)} FROM \${ident(graph.group.relation.target)} AS \${ident("grp")}
      WHERE \${filter} ORDER BY \${ident("grp", "id")} LIMIT \${limit}\`.execute(${db});
    return rows;
  },

  async pairs(graph, relation, ids, limit) {
    if (!ids.length) return [];
    const join = relationTables(relation, "origin", "peer", "bridge");
    const list = ${sql}.join(ids);
    const { rows } = await ${sql}<${Related}>\`SELECT DISTINCT \${ident("origin", "id")} AS \${ident("source")}, \${ident("peer", "id")} AS \${ident("target")}
      FROM \${ident(graph.model)} AS \${ident("origin")} \${join}
      WHERE \${ident("origin", "id")} IN (\${list}) AND \${ident("peer", "id")} IN (\${list})
      ORDER BY \${ident("source")}, \${ident("target")} LIMIT \${limit}\`.execute(${db});
    return rows;
  },

  async neighbors(graph, relation, fields, id, reverse, scope, limit) {
    const join = relationTables(relation, "origin", "peer", "bridge", reverse);
    const { rows } = await ${sql}<${Row}>\`SELECT DISTINCT \${columns("peer", fields, graph.textFields)} FROM \${ident(graph.model)} AS \${ident("origin")} \${join}
      WHERE \${ident("origin", "id")} = \${id} AND \${membership(graph, scope, "peer")}
      ORDER BY \${ident("peer", "id")} LIMIT \${limit}\`.execute(${db});
    return rows;
  },
};
`;
}
