import { code, imp } from "ts-poet";

export const DIAL_CONTRACT_MARKER = "// acaraje:graph-dial-v1";

const z = imp("z@zod");

export default function writeGraphContract() {
  return code`
${DIAL_CONTRACT_MARKER}
export type IdKind = "int" | "bigint" | "string";
export type Pair = { from: string; to: string };
export type PrismaTable = { name: string[]; id: string; uuid: boolean; text: Record<string, string> };
export type PrismaMembership =
  | { table: PrismaTable; pairs: Pair[] }
  | { table: PrismaTable; bridge: string[]; source: string; target: string };
export type Relation =
  | { kind: "prisma"; target: string; field: string; many: boolean; inverse: string; inverseMany: boolean }
  | { kind: "sql"; reverse?: boolean; target: string; pairs: Pair[] }
  | { kind: "join"; target: string; table: string; sourcePairs: Pair[]; targetPairs: Pair[] };

export type DialSector = { value: string; color?: string };
export type DialConfig = { enabled: true; categoryField: string; levelField: string; sectors: DialSector[] };

export interface GraphDefinition {
  id: string;
  label: string;
  model: string;
  idKind: IdKind;
  searchTitle: boolean;
  textFields: string[];
  prismaLookup?: { table: PrismaTable; title: string; dial?: { category: string; level: string }; group?: PrismaMembership };
  node: { titleField: string; detailFields: string[] };
  dial?: DialConfig | { enabled: false };
  layout?: { columnField: string };
  group?: { relation: Relation; labelField: string; idKind: IdKind; textLabel: boolean };
  limits: { initialNodes: number; nodes: number; edges: number; depth: number; search: number; groups: number };
  edges: { relation: Relation; direction: "incoming" | "outgoing"; incomingLabel: string; outgoingLabel: string }[];
}

export type GraphOption = {
  id: string; label: string; model: string; grouped: boolean; relations: string[]; sectors?: DialSector[]; columnField?: string;
  limits: { nodes: number; edges: number; depth: number };
};
export type GraphNode = { id: string; title: string; column?: string; sectorKey?: string; category?: string | null; level?: string | null; fields: { name: string; value: string | null }[] };
export type GraphEdge = { source: string; target: string; relation: number; incomingLabel: string; outgoingLabel: string };
export type GraphChoice = { id: string; label: string };
export type GraphLink = { id: string; title: string; relation: number; direction: "incoming" | "outgoing"; label: string; outsideGroup: boolean };
export type GraphPage = { nodes: GraphNode[]; edges: GraphEdge[]; groups: GraphChoice[]; links: GraphLink[]; partial: boolean };
export type GraphSearch = { results: GraphChoice[]; partial: boolean };

const recordId = ${z}.string().min(1).max(512);
const base = { graph: ${z}.string().min(1).max(64), group: recordId.optional() };
export const graphConnection = ${z}.strictObject({
  ...base, source: recordId, target: recordId, relation: ${z}.number().int().nonnegative(),
});
export type GraphConnection = ${z}.infer<typeof graphConnection>;
export const graphRequest = ${z}.discriminatedUnion("action", [
  ${z}.strictObject({ action: ${z}.literal("list") }),
  ${z}.strictObject({ ...base, action: ${z}.literal("overview"), sector: recordId.optional() }),
  ${z}.strictObject({ ...base, action: ${z}.literal("initial") }),
  ${z}.strictObject({ ...base, action: ${z}.literal("search"), query: ${z}.string().trim().min(1).max(128) }),
  ${z}.strictObject({ ...base, action: ${z}.literal("expand"), id: recordId }),
]);
export type GraphRequest = ${z}.infer<typeof graphRequest>;
export type GraphResult = { action: "list"; graphs: GraphOption[] } |
  { action: "initial" | "expand" | "overview"; page: GraphPage } | { action: "search"; search: GraphSearch };

export function groupId(graph: GraphDefinition, raw: string | undefined): string | undefined {
  if (raw === undefined) return;
  if (!graph.group || toId(raw, graph.group.idKind) === null) throw new GraphRequestError(400, "Choose a valid graph group.");
  return raw;
}

export function toId(value: string, kind: IdKind): string | number | bigint | null {
  if (value.trim().length === 0 || value.length > 512) return null;
  if (kind === "string") return value;
  if (!/^-?\\d+$/.test(value)) return null;
  if (kind === "bigint") return BigInt(value);
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

export function idText(value: unknown): string | null {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "bigint") return null;
  const id = String(value);
  return id.trim() && id.length <= 512 ? id : null;
}

export class GraphRequestError extends Error {
  constructor(readonly status: 400 | 404, message: string) { super(message); }
}
`;
}
