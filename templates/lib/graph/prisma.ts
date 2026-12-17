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
const overviewQuery = imp("overviewQuery@@/lib/graph/display");
const displayExcerpt = imp("displayExcerpt@@/lib/graph/display");
const PrismaTable = imp("t:PrismaTable@@/lib/graph/contract");
const Prisma = imp("t:Prisma@@prisma/client");

export default function writePrismaGraph(dialect: Triggers.Dialect) {
  return code`
type ModelDelegate = {
  update(args: Record<string, unknown>): Promise<unknown>;
  findMany: FindMany;
};
type FindMany = (args: Record<string, unknown>) => Promise<${Row}[]>;
function delegate(model: string, database: ${Prisma}.TransactionClient | typeof ${prisma} = ${prisma}): ModelDelegate {
  const key = model.charAt(0).toLowerCase() + model.slice(1);
  const client = database as unknown as Record<string, ModelDelegate>;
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

// Prisma selects the ordered records using its native relation filters. Fetch only text
// excerpts for those IDs in a second query within the same consistent database snapshot.
function readRows(model: string, table: ${PrismaTable}, fields: string[], args: Record<string, unknown>) {
  const text = [...new Set(fields)].filter((field) => Object.hasOwn(table.text, field));
  if (!text.length) return delegate(model).findMany({ ...args, select: select(fields) });
  const native = fields.filter((field) => !text.includes(field));
  return ${prisma}.$transaction(async (tx: ${Prisma}.TransactionClient) => {
    const rows = await delegate(model, tx).findMany({ ...args, select: select(["id", ...native]) });
    if (!rows.length) return rows;
    const primaryKey = ident(table.id);
    const ids = rows.map((row) => prismaKey(table, row.id as ${GraphId}));
    const excerptColumns = text.map((field) => ${sql}\`\${${displayExcerpt}(ident(table.text[field]))} AS \${ident(field)}\`);
    const query = ${sql}\`SELECT \${primaryKey} AS \${ident("id")}, \${${sql}.join(excerptColumns)}
      FROM \${ident(...table.name)} WHERE \${primaryKey} IN (\${${sql}.join(ids)})\`.compile(${viewQueryBuilder});
    const excerpts = await tx.$queryRawUnsafe(query.sql, ...query.parameters) as ${Row}[];
    const byId = new Map(excerpts.map((row) => [String(row.id), row]));
    return rows.map((row) => ({ ...byId.get(String(row.id)), ...row }));
  }, { isolationLevel: "${dialect === "sqlite" ? "Serializable" : "RepeatableRead"}" });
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
    : ${sql}\`\${idColumn} AS \${ident("id")}, \${${displayExcerpt}(titleColumn)} AS \${ident(graph.node.titleField)}\`;
  const filters = [${searchCondition}(graph, idColumn, titleColumn, search, table.uuid)];
  if (group && scope.group !== undefined) filters.push(searchMembership(group, table.id, scope.group));
  const query = ${sql}\`SELECT \${fields} FROM \${ident(...table.name)} AS \${ident("node")}
    WHERE \${${sql}.join(filters, ${sql}\` AND \`)} ORDER BY \${idColumn} LIMIT \${limit}\`;
  return ${runViewQuery}<${Row}>(query.compile(${viewQueryBuilder}));
}

export const graphAdapter: ${Adapter} = {
  async connect(graph, descriptor, source, target) {
    const relation = prismaRelation(descriptor);
    // Update from the singular end when possible. Both predicates guard against reparenting.
    const reverse = relation.many && !relation.inverseMany;
    const field = reverse ? relation.inverse : relation.field;
    const inverse = reverse ? relation.field : relation.inverse;
    const [id, peer] = reverse ? [target, source] : [source, target];
    const model = delegate(graph.model);
    await model.update({
      where: { id, [field]: relation.many && relation.inverseMany ? { none: { id: peer } } : null },
      data: { [field]: { connect: { id: peer, ...(!relation.inverseMany && !reverse ? { [inverse]: null } : {}) } } },
      select: { id: true },
    });
  },
  overview(graph, scope, selection) {
    const { table, title, dial, group } = graph.prismaLookup!;
    if (!dial) throw new Error("Missing Dial columns");
    const member = group && scope.group !== undefined ? searchMembership(group, table.id, scope.group) : ${sql}\`1 = 1\`;
    const query = ${overviewQuery}(table.name, table.id, title, dial.category, dial.level, member, selection);
    return ${runViewQuery}<${Row}>(query.compile(${viewQueryBuilder}));
  },

  list(graph, fields, scope, limit, search, id) {
    if (search && graph.searchTitle) return searchRows(graph, scope, limit, search);
    const where: Record<string, unknown> = groupWhere(graph, scope);
    if (id !== undefined) where.id = id;
    if (search) {
      const exact = ${databaseId}(search, graph.idKind);
      if (exact === null) return Promise.resolve([]);
      where.id = exact;
    }
    return readRows(graph.model, graph.prismaLookup!.table, fields, { where, orderBy: order, take: limit });
  },

  groups(graph, limit, id) {
    if (!graph.group) return Promise.resolve([]);
    return readRows(graph.group.relation.target, graph.prismaLookup!.group!.table, ["id", graph.group.labelField], {
      where: id === undefined ? {} : { id }, orderBy: order, take: limit,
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
    return readRows(graph.model, graph.prismaLookup!.table, fields, {
      where: { AND: [groupWhere(graph, scope), { [field]: { [many ? "some" : "is"]: { id } } }] },
      orderBy: order, take: limit,
    });
  },
};
`;
}
