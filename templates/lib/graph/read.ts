import { code, imp } from "ts-poet";

const graphAdapter = imp("graphAdapter@@/lib/graph/database");
const nodeFields = imp("nodeFields@@/lib/graph/adapter");
const GraphId = imp("t:GraphId@@/lib/graph/adapter");
const Row = imp("t:Row@@/lib/graph/adapter");
const Scope = imp("t:Scope@@/lib/graph/adapter");
const GraphDefinition = imp("t:GraphDefinition@@/lib/graph/contract");
const GraphRequest = imp("t:GraphRequest@@/lib/graph/contract");
const GraphResult = imp("t:GraphResult@@/lib/graph/contract");
const GraphPage = imp("t:GraphPage@@/lib/graph/contract");
const GraphConnection = imp("t:GraphConnection@@/lib/graph/contract");
const GraphNode = imp("t:GraphNode@@/lib/graph/contract");
const GraphEdge = imp("t:GraphEdge@@/lib/graph/contract");
const GraphLink = imp("t:GraphLink@@/lib/graph/contract");
const GraphChoice = imp("t:GraphChoice@@/lib/graph/contract");
const GraphRequestError = imp("GraphRequestError@@/lib/graph/contract");
const idText = imp("idText@@/lib/graph/contract");
const toId = imp("toId@@/lib/graph/contract");
const groupId = imp("groupId@@/lib/graph/contract");
const displayText = imp("displayText@@/lib/graph/display");

export default function writeGraphRead() {
  return code`
import config from "@/lib/graph/config.json";

const graphs = config as unknown as ${GraphDefinition}[];
const db = ${graphAdapter};

function choices(rows: ${Row}[], label: string): ${GraphChoice}[] {
  return rows.flatMap((row) => {
    const id = ${idText}(row.id);
    return id === null ? [] : [{ id, label: ${displayText}(row[label]) || id }];
  });
}

function dialPosition(row: ${Row}) {
  return {
    sectorKey: ${idText}(row.sector_key) ?? undefined,
    category: ${displayText}(row.category) || null,
    level: ${displayText}(row.level)?.trim() || null,
  };
}

function nodes(graph: ${GraphDefinition}, rows: ${Row}[]): ${GraphNode}[] {
  return rows.flatMap((row) => {
    const id = ${idText}(row.id);
    if (id === null) return [];
    return [{
      id,
      title: ${displayText}(row[graph.node.titleField]) || id,
      column: graph.layout ? (${displayText}(row[graph.layout.columnField]) ?? "Unassigned") : undefined,
      fields: graph.node.detailFields.map((name) => ({ name, value: ${displayText}(row[name]) })),
    }];
  });
}

async function graphEdges(graph: ${GraphDefinition}, loaded: ${GraphNode}[]): Promise<{ edges: ${GraphEdge}[]; partial: boolean }> {
  const ids = loaded.flatMap((node) => {
    const id = ${toId}(node.id, graph.idKind);
    return id === null ? [] : [id];
  });
  const visible = new Set(loaded.map((node) => node.id));
  const found = new Map<string, ${GraphEdge}>();
  for (const [index, edge] of graph.edges.entries()) {
    const pairs = await db.pairs(graph, edge.relation, ids, graph.limits.edges - found.size + 1);
    for (const pair of pairs) {
      const from = ${idText}(pair.source);
      const to = ${idText}(pair.target);
      if (from === null || to === null || !visible.has(from) || !visible.has(to)) continue;
      const [source, target] = edge.direction === "outgoing" ? [from, to] : [to, from];
      const key = JSON.stringify([source, target, index]);
      if (found.has(key)) continue;
      if (found.size === graph.limits.edges) return { edges: [...found.values()], partial: true };
      found.set(key, { source, target, relation: index, incomingLabel: edge.incomingLabel, outgoingLabel: edge.outgoingLabel });
    }
  }
  return { edges: [...found.values()], partial: false };
}

async function addDialPositions(graph: ${GraphDefinition}, scope: ${Scope}, list: ${GraphNode}[]) {
  if (graph.dial?.enabled && list.length) {
    const loaded = new Map(list.map(node => [node.id, node]));
    const positions = await db.overview(graph, scope, { ids: list.map((node) => node.id) });
    for (const row of positions) {
      const key = ${idText}(row.id);
      const node = key === null ? undefined : loaded.get(key);
      if (node) Object.assign(node, dialPosition(row));
    }
  }
}

async function expand(graph: ${GraphDefinition}, id: ${GraphId}, scope: ${Scope}): Promise<${GraphPage}> {
  const fields = ${nodeFields}(graph);
  const [record] = await db.list(graph, fields, scope, 1, undefined, id);
  const [root] = record ? nodes(graph, [record]) : [];
  if (!root) throw new ${GraphRequestError}(404, "This record is unavailable in the selected graph or group.");

  const loaded = new Map([[root.id, root]]);
  const links: ${GraphLink}[] = [];
  let partial = false;
  for (const [index, edge] of graph.edges.entries()) {
    for (const reverse of [false, true]) {
      const direction = reverse === (edge.direction === "outgoing") ? "incoming" : "outgoing";
      const label = direction === "incoming" ? edge.incomingLabel : edge.outgoingLabel;
      const take = Math.min(graph.limits.nodes, graph.limits.edges);
      const rows = await db.neighbors(graph, edge.relation, fields, id, reverse, scope, take + 1);
      if (rows.length > take) partial = true;
      for (const peer of nodes(graph, rows.slice(0, take))) {
        if (!loaded.has(peer.id) && loaded.size >= graph.limits.nodes) {
          partial = true;
          continue;
        }
        loaded.set(peer.id, peer);
        if (links.length < graph.limits.edges) links.push({
          id: peer.id, title: peer.title, relation: index, direction, label, outsideGroup: false,
        });
        else partial = true;
      }

      if (scope.group !== undefined && (!partial || links.length < graph.limits.edges)) {
        const outsideLimit = Math.min(10, graph.limits.edges - links.length);
        const fields = outsideLimit > 0 ? ["id", graph.node.titleField] : ["id"];
        const outside = await db.neighbors(graph, edge.relation, fields, id, reverse, { ...scope, outside: true }, outsideLimit + 1);
        if (outside.length > outsideLimit) partial = true;
        for (const peer of choices(outside.slice(0, outsideLimit), graph.node.titleField)) {
          links.push({ id: peer.id, title: peer.label, relation: index, direction, label, outsideGroup: true });
        }
      }
    }
  }
  const list = [...loaded.values()];
  await addDialPositions(graph, scope, list);
  const connected = await graphEdges(graph, list);
  return { nodes: list, edges: connected.edges, links, groups: [], partial: partial || connected.partial };
}

export async function connectGraph(input: ${GraphConnection}) {
  const graph = graphs.find(candidate => candidate.id === input.graph);
  const edge = graph?.edges[input.relation];
  if (!graph || !edge) throw new ${GraphRequestError}(400, "Choose a configured relationship.");
  const source = ${toId}(input.source, graph.idKind);
  const target = ${toId}(input.target, graph.idKind);
  if (source === null || target === null || source === target) throw new ${GraphRequestError}(400, "Choose two different records.");
  const group = ${groupId}(graph, input.group);
  const scope = { group: group === undefined ? undefined : ${toId}(group, graph.group!.idKind)! };
  const [from, to] = edge.direction === "outgoing" ? [source, target] : [target, source];
  for (const id of [from, to]) {
    if (!(await db.list(graph, ["id"], scope, 1, undefined, id)).length)
      throw new ${GraphRequestError}(404, "A record is unavailable in this group.");
  }
  try {
    await db.connect(graph, edge.relation, from, to);
  } catch {
    throw new ${GraphRequestError}(400, "Cannot add this link. Check for an existing relationship or required fields on the join table.");
  }
  return { linked: true };
}

export async function readGraph(request: ${GraphRequest}): Promise<${GraphResult}> {
  if (request.action === "list") return { action: "list", graphs: graphs.map((graph) => ({
    id: graph.id, label: graph.label, model: graph.model, grouped: !!graph.group, relations: graph.edges.map(edge => edge.outgoingLabel), columnField: graph.layout?.columnField,
    sectors: graph.dial?.enabled ? graph.dial.sectors : undefined,
    limits: { nodes: graph.limits.nodes, edges: graph.limits.edges, depth: graph.limits.depth },
  })) };

  const graph = graphs.find((candidate) => candidate.id === request.graph);
  if (!graph) throw new ${GraphRequestError}(404, "This graph is no longer configured. Select another graph.");
  const rawGroup = ${groupId}(graph, request.group);
  const group = rawGroup === undefined ? undefined : ${toId}(rawGroup, graph.group!.idKind)!;
  const scope: ${Scope} = { group };
  const choice = group === undefined ? null : (await db.groups(graph, 1, group))[0];
  if (group !== undefined && !choice) throw new ${GraphRequestError}(404, "This group is no longer available. Select All.");

  if (request.action === "search") {
    const take = graph.limits.search;
    const rows = await db.list(graph, ["id", graph.node.titleField], scope, take + 1, request.query);
    return { action: "search", search: { results: choices(rows.slice(0, take), graph.node.titleField), partial: rows.length > take } };
  }
  if (request.action === "expand") {
    const id = ${toId}(request.id, graph.idKind);
    if (id === null) throw new ${GraphRequestError}(400, "Choose a valid record id.");
    return { action: "expand", page: await expand(graph, id, scope) };
  }

  const overview = request.action === "overview";
  if (overview && !graph.dial?.enabled) throw new ${GraphRequestError}(400, "Dial is disabled for this graph.");
  const take = overview ? graph.limits.nodes : graph.limits.initialNodes;
  const rows = overview ? await db.overview(graph, scope, { limit: take + 1, sector: request.sector })
    : await db.list(graph, ${nodeFields}(graph), scope, take + 1);
  const loaded = overview ? rows.slice(0, take).flatMap((row) => {
    const id = ${idText}(row.id);
    return id === null ? [] : [{
      id, title: ${displayText}(row.title) || id, fields: [],
      ...dialPosition(row),
    }];
  }) : nodes(graph, rows.slice(0, take));
  if (!overview) await addDialPositions(graph, scope, loaded);
  const connected = await graphEdges(graph, loaded);
  const groups = graph.group ? await db.groups(graph, graph.limits.groups + 1) : [];
  const available = graph.group ? choices(groups.slice(0, graph.limits.groups), graph.group.labelField) : [];
  if (choice && graph.group && !available.some((group) => group.id === ${idText}(choice.id))) {
    available.splice(graph.limits.groups - 1, 1, ...choices([choice], graph.group.labelField));
  }
  return { action: request.action, page: {
    nodes: loaded, edges: connected.edges, groups: available, links: [],
    partial: rows.length > take || groups.length > graph.limits.groups || connected.partial || loaded.length < Math.min(take, rows.length),
  } };
}
`;
}
