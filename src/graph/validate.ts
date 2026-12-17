import { recordIdKind } from "../../templates/lib/crud/record-ids";
import { prismaRelationArguments } from "../metadata/prisma-declarations";
import type { GraphInput } from "./design";

type Field = PrismaSchema.PrismaField;
type Model = PrismaSchema.PrismaModel;
type Pair = { from: string; to: string };
type PrismaTable = { name: string[]; id: string; uuid: boolean; text: Record<string, string> };
type PrismaMembership =
  | { table: PrismaTable; pairs: Pair[] }
  | { table: PrismaTable; bridge: string[]; source: string; target: string };

type PrismaLookup = { table: PrismaTable; title: string; dial?: { category: string; level: string }; group?: PrismaMembership };

export type GraphRelation =
  | { kind: "prisma"; target: string; field: string; many: boolean; inverse: string; inverseMany: boolean }
  | { kind: "sql"; reverse?: boolean; target: string; pairs: Pair[] }
  | { kind: "join"; target: string; table: string; sourcePairs: Pair[]; targetPairs: Pair[] };

export type GraphDefinition = Omit<GraphInput, "edges" | "group"> & {
  idKind: ReturnType<typeof recordIdKind>;
  searchTitle: boolean;
  textFields: string[];
  edges: (Omit<GraphInput["edges"][number], "relation"> & { relation: GraphRelation })[];
  group?: { relation: GraphRelation; labelField: string; idKind: ReturnType<typeof recordIdKind>; textLabel: boolean };
  prismaLookup?: PrismaLookup;
};

function isText(type: string): boolean {
  return /^(string|uuid|citext|text|tinytext|mediumtext|longtext|(?:n?varchar|character varying|n?char|character)(?:\(|$))/i.test(type);
}

function isScalar(field: Field | undefined, orm: "prisma" | "pure-sql"): field is Field {
  return !!field && !field.isList && !field.type.endsWith("[]") && !field.attributes.includes("@ignore") && (!field.isRelation || orm === "pure-sql") &&
    !/password|passwd|secret|token|hash$/i.test(field.name) &&
    !/^(bytes|bytea|blob|tinyblob|mediumblob|longblob|binary|varbinary|json|jsonb|unsupported)\b/i.test(field.type) &&
    !field.attributes.some((attribute) => /password|passwd|secret|token|hash"\)$/i.test(attribute) && attribute.startsWith("@map("));
}

function identity(model: Model, orm: "prisma" | "pure-sql") {
  const keys = model.fields.filter((field) => field.isId);
  const [key] = keys;
  if (keys.length !== 1 || key?.name !== "id" || !isScalar(key, orm)) return null;
  if (orm === "prisma") return /^(String|Int|BigInt)$/.test(key.type ?? "") ? recordIdKind(model) : null;
  if (isText(key.type)) return "string";
  if (/^(integer|int|smallint|tinyint|mediumint|serial|int2|int4)\b/i.test(key.type ?? "")) return "int";
  if (/^(bigint|bigserial|int8)\b/i.test(key.type ?? "")) return "bigint";
  return null;
}

function prismaRelation(model: Model, reference: string, models: Map<string, Model>): GraphRelation | undefined {
  const field = model.fields.find((field) => field.name === reference && field.isRelation);
  const target = field && models.get(field.type);
  if (!field || !target) return;
  const relationName = (field: Field) => prismaRelationArguments(field.rawLine ?? "").name;
  const inverse = target.fields.filter((candidate) =>
    candidate.name !== (target === model ? reference : "") && candidate.isRelation &&
    candidate.type === model.name && relationName(candidate) === relationName(field),
  );
  if (inverse.length !== 1) return;
  return { kind: "prisma", target: target.name, field: reference, many: field.isList, inverse: inverse[0].name, inverseMany: inverse[0].isList };
}

function prismaTable(model: Model, textFields: string[]): PrismaTable | undefined {
  const table = model.table;
  const key = table?.columns.find((column) => column.field === "id");
  if (!table || !key) return;
  const text = Object.fromEntries(table.columns.flatMap(({ field, name }) =>
    field && field !== "id" && textFields.includes(field) ? [[field, name]] : [],
  ));
  return { name: table.schema ? [table.schema, table.name] : [table.name], id: key.name, uuid: /^uuid$/i.test(key.type ?? ""), text };
}

const prismaColumn = (model: Model, field: string) => model.table?.columns.find((column) => column.field === field)?.name;

function prismaMembership(model: Model, target: Model, relation: Extract<GraphRelation, { kind: "prisma" }>, table: PrismaTable): PrismaMembership | undefined {
  const sourceField = model.fields.find((field) => field.name === relation.field)!;
  const targetField = target.fields.find((field) => field.name === relation.inverse)!;
  const source = prismaRelationArguments(sourceField.rawLine ?? "");
  const inverse = prismaRelationArguments(targetField.rawLine ?? "");
  if (sourceField.isList && targetField.isList) {
    const sourceFirst = model === target ? sourceField.name < targetField.name : model.name < target.name;
    const first = sourceFirst ? model : target;
    const last = sourceFirst ? target : model;
    const joinName = "_" + (source.name ?? (first.name + "To" + last.name));
    const schema = first.table?.schema;
    return { table, bridge: schema ? [schema, joinName] : [joinName], source: sourceFirst ? "A" : "B", target: sourceFirst ? "B" : "A" };
  }
  const reverse = source.fields.length === 0;
  const keys = reverse ? inverse : source;
  const fromFields = reverse ? keys.references : keys.fields;
  const toFields = reverse ? keys.fields : keys.references;
  const pairs = fromFields.flatMap((field, index) => {
    const from = prismaColumn(model, field);
    const to = prismaColumn(target, toFields[index]);
    return from !== undefined && to !== undefined ? [{ from, to }] : [];
  });
  if (pairs.length && pairs.length === fromFields.length && pairs.length === toFields.length) return { table, pairs };
}

function sqlRelation(model: string, reference: string, schema: PrismaSchema.ParsedSchema): GraphRelation | undefined {
  // A SQL relation is a foreign-key column, incoming:Table.column, or a pair of keys on a join table.
  if (reference.startsWith("via:")) {
    const [table, source, target, extra] = reference.slice(4).split(".");
    if (!table || !source || !target || extra || source === target) return;
    const from = schema.relations.filter((r) => r.from === table && r.fromField === source && r.to === model && r.columnPairs?.length);
    const to = schema.relations.filter((r) => r.from === table && r.fromField === target && r.columnPairs?.length);
    if (from.length === 1 && to.length === 1) return {
      kind: "join", table, target: to[0].to, sourcePairs: from[0].columnPairs!, targetPairs: to[0].columnPairs!,
    };
    return;
  }
  const incoming = reference.startsWith("incoming:");
  const [source, field, extra] = incoming ? reference.slice(9).split(".") : [model, reference, undefined];
  if (!source || !field || extra) return;
  const matching = schema.relations.filter((r) =>
    r.from === source && r.fromField === field && (!incoming || r.to === model) && r.columnPairs?.length,
  );
  if (matching.length !== 1) return;
  const r = matching[0];
  return { kind: "sql", reverse: incoming, target: incoming ? r.from : r.to, pairs: incoming ? r.columnPairs!.map((pair) => ({ from: pair.to, to: pair.from })) : r.columnPairs! };
}

export function resolveGraphs(
  inputs: GraphInput[],
  schema: PrismaSchema.ParsedSchema,
  orm: "prisma" | "pure-sql",
  excludedModels: string[] = [],
): { ok: true; graphs: GraphDefinition[] } | { ok: false; issues: string[] } {
  const models = new Map(schema.models.filter((model) => !excludedModels.includes(model.name)).map((model) => [model.name, model]));
  const ids = new Set<string>();
  const issues: string[] = [];
  const graphs: GraphDefinition[] = [];
  for (const input of inputs) {
    const start = issues.length;
    const issue = (message: string) => issues.push(`GRAPH.config.graphs "${input.id}": ${message}`);
    if (ids.has(input.id)) issue("graph id must be unique");
    ids.add(input.id);
    const model = models.get(input.model);
    if (!model) {
      issue(`model "${input.model}" is not available in the panel`);
      continue;
    }
    const idKind = identity(model, orm);
    if (!idKind) issue(`model "${model.name}" needs a single primary key named "id" with a supported CRUD type`);
    const display = (on: Model, field: string, role: string) => {
      if (!isScalar(on.fields.find((candidate) => candidate.name === field), orm)) {
        issue(`${role} "${on.name}.${field}" must be an available scalar display field`);
      }
    };
    display(model, input.node.titleField, "title field");
    for (const field of input.node.detailFields) display(model, field, "detail field");
    if (input.layout) display(model, input.layout.columnField, "column field");
    const dial = input.dial?.enabled ? input.dial : undefined;
    if (dial) {
      display(model, dial.categoryField, "Dial category field");
      display(model, dial.levelField, "Dial level field");
    }
    const relationFor = (reference: string) => {
      const relation = orm === "prisma" ? prismaRelation(model, reference, models) : sqlRelation(model.name, reference, schema);
      if (!relation || !models.has(relation.target) || (relation.kind === "join" && !models.has(relation.table))) {
        issue(`relation "${model.name}.${reference}" is missing, ambiguous, or unavailable in the panel`);
        return;
      }
      return relation;
    };
    const edgeNames = new Set<string>();
    const edges = input.edges.flatMap((edge) => {
      if (edgeNames.has(edge.relation)) issue(`edge relation "${edge.relation}" is configured twice`);
      edgeNames.add(edge.relation);
      const relation = relationFor(edge.relation);
      if (!relation) return [];
      if (relation.target !== model.name) {
        issue(`edge relation "${edge.relation}" must connect two ${model.name} records; use group for membership in another model`);
        return [];
      }
      return [{ ...edge, relation }];
    });
    let group: GraphDefinition["group"];
    if (input.group) {
      const relation = relationFor(input.group.relation);
      if (relation) {
        const target = models.get(relation.target)!;
        const groupId = identity(target, orm);
        if (!groupId) issue(`group model "${target.name}" needs a single primary key named "id" with a supported type`);
        display(target, input.group.labelField, "group label field");
        const textLabel = isText(target.fields.find((field) => field.name === input.group?.labelField)?.type ?? "");
        if (groupId) group = { relation, labelField: input.group.labelField, idKind: groupId, textLabel };
      }
    }
    const displayFields = new Set([input.node.titleField, ...input.node.detailFields, input.layout?.columnField, dial?.categoryField, dial?.levelField]);
    const textFields = model.fields.filter((field) => displayFields.has(field.name) && isText(field.type)).map((field) => field.name);
    let prismaLookup: PrismaLookup | undefined;
    if (orm === "prisma" && start === issues.length) {
      const table = prismaTable(model, textFields);
      const title = prismaColumn(model, input.node.titleField);
      if (!table || title === undefined) issue("could not resolve the model's database columns");
      else {
        prismaLookup = { table, title };
        if (dial) {
          const category = prismaColumn(model, dial.categoryField);
          const level = prismaColumn(model, dial.levelField);
          if (!category || !level) issue("could not resolve Dial database columns");
          else prismaLookup.dial = { category, level };
        }
        if (group?.relation.kind === "prisma") {
          const target = models.get(group.relation.target)!;
          const groupTable = prismaTable(target, group.textLabel ? [group.labelField] : []);
          prismaLookup.group = groupTable && prismaMembership(model, target, group.relation, groupTable);
          if (!prismaLookup.group) issue(`could not resolve the database columns for group relation "${input.group?.relation}"`);
        }
      }
    }
    if (start === issues.length && idKind) {
      graphs.push({
        ...input, idKind, edges, group, prismaLookup, textFields,
        searchTitle: isText(model.fields.find((field) => field.name === input.node.titleField)!.type),
      });
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true, graphs };
}
