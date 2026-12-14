import { code, imp } from "ts-poet";

const GraphDefinition = imp("t:GraphDefinition@@/lib/graph/contract");
const Relation = imp("t:Relation@@/lib/graph/contract");
const IdKind = imp("t:IdKind@@/lib/graph/contract");
const toId = imp("toId@@/lib/graph/contract");
const idText = imp("idText@@/lib/graph/contract");

export default function writeGraphAdapter() {
  return code`
export type Row = Record<string, unknown>;
export type GraphId = Exclude<ReturnType<typeof ${toId}>, null>;
export type Scope = { group?: GraphId; outside?: boolean };
export type Related = { source: GraphId; target: GraphId };

export interface Adapter {
  overview(graph: ${GraphDefinition}, scope: Scope, limit: number, sector?: string): Promise<Row[]>;
  list(graph: ${GraphDefinition}, fields: string[], scope: Scope, limit: number, search?: string, id?: GraphId): Promise<Row[]>;
  groups(graph: ${GraphDefinition}, limit: number, id?: GraphId): Promise<Row[]>;
  pairs(graph: ${GraphDefinition}, relation: ${Relation}, ids: GraphId[], limit: number): Promise<Related[]>;
  neighbors(graph: ${GraphDefinition}, relation: ${Relation}, fields: string[], id: GraphId, reverse: boolean, scope: Scope, limit: number): Promise<Row[]>;
}

/** The only record fields the graph reads from either database adapter. */
export function nodeFields(graph: ${GraphDefinition}): string[] {
  return [...new Set(["id", graph.node.titleField, ...graph.node.detailFields, ...(graph.dial?.enabled ? [graph.dial.categoryField, graph.dial.levelField] : []), ...(graph.layout ? [graph.layout.columnField] : [])])];
}

export function databaseId(value: unknown, kind: ${IdKind}): GraphId | null {
  const text = ${idText}(value);
  return text === null ? null : ${toId}(text, kind);
}
`;
}
