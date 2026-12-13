import { code, imp } from "ts-poet";

const prisma = imp("prisma@@/lib/prisma");
const Adapter = imp("t:Adapter@@/lib/graph/adapter");
const Row = imp("t:Row@@/lib/graph/adapter");
const Related = imp("t:Related@@/lib/graph/adapter");
const Scope = imp("t:Scope@@/lib/graph/adapter");
const GraphDefinition = imp("t:GraphDefinition@@/lib/graph/contract");
const Relation = imp("t:Relation@@/lib/graph/contract");
const databaseId = imp("databaseId@@/lib/graph/adapter");
const searchCondition = imp("searchCondition@@/lib/graph/search");
const PrismaMembership = imp("t:PrismaMembership@@/lib/graph/contract");
const GraphId = imp("t:GraphId@@/lib/graph/adapter");
const sql = imp("sql@kysely");
const viewQueryBuilder = imp("viewQueryBuilder@@/lib/views/database");
const runViewQuery = imp("runViewQuery@@/lib/views/database");
const PrismaTable = imp("t:PrismaTable@@/lib/graph/contract");

export default function writePrismaGraph(dialect: Triggers.Dialect) {
  return code`
type FindMany = (args: Record<string, unknown>) => Promise<${Row}[]>;
function delegate(model: string): { findMany: FindMany } {
  const key = model.charAt(0).toLowerCase() + model.slice(1);
  const client = ${prisma} as unknown as Record<string, { findMany: FindMany }>;
  return client[key];
}

function prismaRelation(relation: ${Relation}) {
  if (relation.kind !== "prisma") throw new Error("Expected a Prisma graph relation.");
  return relation;
}

const select = (fields: string[]) => Object.fromEntries(fields.map((field) => [field, true]));

function groupWhere(graph: ${GraphDefinition}, scope: ${Scope}) {
  if (scope.group === undefined || !graph.group) return {};
  const relation = prismaRelation(graph.group.relation);
  const member = { [relation.field]: { [relation.many ? "some" : "is"]: { id: scope.group } } };
  return scope.outside ? { NOT: member } : member;
}

const order = { id: "asc" };
const ident = ${sql}.id;

function prismaKey(table: ${PrismaTable}, id: ${GraphId}) {
  return table.uuid ? ${sql}\`CAST(\${id} AS uuid)\` : ${sql}\`\${id}\`;
}

function searchMembership(group: ${PrismaMembership}, sourceId: string, id: ${GraphId}) {
  const table = ident(...group.table.name);
  const groupId = ident("grp", group.table.id);
  const match = ${sql}\`\${groupId} = \${prismaKey(group.table, id)}\`;
  if ("bridge" in group) {
    return ${sql}\`EXISTS (SELECT 1 FROM \${ident(...group.bridge)} AS \${ident("bridge")}
      JOIN \${table} AS \${ident("grp")} ON \${ident("bridge", group.target)} = \${groupId}
      WHERE \${ident("bridge", group.source)} = \${ident("node", sourceId)} AND \${match})\`;
  }
  const pairs = group.pairs.map(({ from, to }) => ${sql}\`\${ident("node", from)} = \${ident("grp", to)}\`);
  return ${sql}\`EXISTS (SELECT 1 FROM \${table} AS \${ident("grp")} WHERE \${${sql}.join(pairs, ${sql}\` AND \`)} AND \${match})\`;
}

// Prisma's contains filter treats LIKE metacharacters as patterns. Use the same escaped
// predicate as the SQL adapter, and apply membership before the result limit.
function searchRows(graph: ${GraphDefinition}, scope: ${Scope}, limit: number, search: string) {
  const { table, title, group } = graph.prismaLookup!;
  const idColumn = ident("node", table.id);
  const titleColumn = ident("node", title);
  const fields = graph.node.titleField === "id" ? ${sql}\`\${idColumn} AS \${ident("id")}\`
    : ${sql}\`\${idColumn} AS \${ident("id")}, \${${sql}\`CAST(\${titleColumn} AS ${dialect === "mysql" ? "CHAR" : "TEXT"})\`} AS \${ident(graph.node.titleField)}\`;
  const filters = [${searchCondition}(graph, idColumn, titleColumn, search, table.uuid)];
  if (group && scope.group !== undefined) filters.push(searchMembership(group, table.id, scope.group));
  const query = ${sql}\`SELECT \${fields} FROM \${ident(...table.name)} AS \${ident("node")}
    WHERE \${${sql}.join(filters, ${sql}\` AND \`)} ORDER BY \${idColumn} LIMIT \${limit}\`;
  return ${runViewQuery}<${Row}>(query.compile(${viewQueryBuilder}));
}

export const graphAdapter: ${Adapter} = {
  list(graph, fields, scope, limit, search, id) {
    if (search && graph.searchTitle) return searchRows(graph, scope, limit, search);
    const where: Record<string, unknown> = groupWhere(graph, scope);
    if (id !== undefined) where.id = id;
    if (search) {
      const exact = ${databaseId}(search, graph.idKind);
      if (exact === null) return Promise.resolve([]);
      where.id = exact;
    }
    return delegate(graph.model).findMany({ where, select: select(fields), orderBy: order, take: limit });
  },

  groups(graph, limit, id) {
    if (!graph.group) return Promise.resolve([]);
    return delegate(graph.group.relation.target).findMany({
      where: id === undefined ? {} : { id }, select: select(["id", graph.group.labelField]), orderBy: order, take: limit,
    });
  },

  async pairs(graph, descriptor, ids, limit) {
    const relation = prismaRelation(descriptor);
    const subset = { id: { in: ids } };
    const rows = await delegate(graph.model).findMany({
      where: subset, orderBy: order, take: ids.length,
      select: {
        id: true,
        [relation.field]: {
          select: { id: true },
          ...(relation.many ? { where: subset, take: Math.min(ids.length, limit), orderBy: order } : {}),
        },
      },
    });
    const selected = new Set(ids.map(String));
    const pairs: ${Related}[] = [];
    for (const row of rows) {
      const source = ${databaseId}(row.id, graph.idKind);
      if (source === null) continue;
      const value = row[relation.field];
      for (const item of Array.isArray(value) ? value : value ? [value] : []) {
        const target = ${databaseId}(item.id, graph.idKind);
        if (target === null || !selected.has(String(target))) continue;
        pairs.push({ source, target });
        if (pairs.length >= limit) return pairs;
      }
    }
    return pairs;
  },

  neighbors(graph, descriptor, fields, id, reverse, scope, limit) {
    const relation = prismaRelation(descriptor);
    // Query the destination directly. Use its relation back to the source to select the neighbors.
    const field = reverse ? relation.field : relation.inverse;
    const many = reverse ? relation.many : relation.inverseMany;
    return delegate(graph.model).findMany({
      where: { AND: [groupWhere(graph, scope), { [field]: { [many ? "some" : "is"]: { id } } }] },
      select: select(fields), orderBy: order, take: limit,
    });
  },
};
`;
}
