import { code, imp } from "ts-poet";

const reverseChange = imp("reverseChange@@/lib/crud/reversals");
const auditColumnOf = imp("auditColumnOf@@/lib/crud/reversals");
const ReversalRequest = imp("t:ReversalRequest@@/lib/crud/reversals");
const ReversalOutcome = imp("t:ReversalOutcome@@/lib/crud/reversals");
const ReversalStore = imp("t:ReversalStore@@/lib/crud/reversals");
const auditedTransaction = imp("auditedTransaction@@/lib/audit/context");
const describePrismaError = imp("describePrismaError@@/lib/crud/prisma-duplication");
const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const withAuditEvents = imp("withAuditEvents@@/lib/audit/context");
const undoableWrite = imp("undoableWrite@@/lib/crud/undo");
const redeemUndo = imp("redeemUndo@@/lib/crud/undo");
const UndoableWrite = imp("t:UndoableWrite@@/lib/crud/undo");
const UndoState = imp("t:UndoState@@/lib/crud/undo");
const UndoTicket = imp("t:UndoTicket@@/lib/crud/undo");

// Written to lib/crud/prisma-reversals.ts for orm "prisma": Record Restoration's inverse writes
// (lib/crud/reversals.ts) over Prisma, in one audited interactive transaction.
const writePrismaReversals = (dialect: "postgresql" | "mysql" | "sqlite") => code`
${dialect === "sqlite" ? "" : code`
// Read the current mapped values after acquiring the lock, including under MySQL's default isolation.
const REVERSAL_TRANSACTION = { maxWait: 10_000, timeout: 60_000, isolationLevel: "ReadCommitted" as const };
`}

function delegateOf(model: string): string {
  return model.charAt(0).toLowerCase() + model.slice(1);
}

/**
 * The relations through which other records can refer to a record of \`model\`: every relation
 * field that holds no foreign key on this side (back-relations, one-to-one or one-to-many, and
 * implicit many-to-many links, whose rows Prisma removes along with the record).
 */
export function referringPrismaRelations(model: string): { name: string; list: boolean }[] {
  const schema = ${parsedSchema};
  const models = new Set(schema.models.map((candidate) => candidate.name));
  const fields = schema.models.find((candidate) => candidate.name === model)?.fields ?? [];
  return fields
    .filter((field) => field.isRelation && models.has(field.type))
    .filter((field) => field.isList || !(field.attributes.find((attribute) => attribute.startsWith("@relation(")) ?? "").includes("fields:"))
    .map((field) => ({ name: field.name, list: field.isList }));
}

/** Reads a record of \`model\` and what refers to it, through \`tx\` (a transaction client). */
export function prismaUndoState(tx: any, model: string): ${UndoState} {
  const delegate = delegateOf(model);
  return {
    read: ${dialect === "sqlite" ? code`(keyColumn, id) => tx[delegate].findUnique({ where: { [keyColumn]: id } })` : code`async (keyColumn, id) => {
      const definition = ${parsedSchema}.models.find((candidate) => candidate.name === model)!;
      const key = definition.fields.find((field) => field.name === keyColumn)!;
      const delimiter = ${JSON.stringify(dialect === "postgresql" ? '"' : "`")};
      const quote = (name: string) => delimiter + name.split(delimiter).join(delimiter + delimiter) + delimiter;
      const table = [definition.table?.schema, definition.mapName ?? model].filter((part): part is string => !!part).map(quote).join(".");
      const column = quote(${auditColumnOf}(key));
      const bind = ${dialect === "postgresql" ? code`key.attributes.includes("@db.Uuid") ? "$1::uuid" : key.attributes.includes("@db.Citext") ? "$1::citext" : "$1"` : code`"?"`};
      // Hold the physical row before reading it through Prisma for its mapped fields and types.
      const locked = await tx.$queryRawUnsafe("SELECT 1 AS locked FROM " + table + " WHERE " + column + " = " + bind + " FOR UPDATE", id);
      return locked.length ? tx[delegate].findUnique({ where: { [keyColumn]: id } }) : null;
    }`},
    referringRelations: async (keyColumn, id) => {
      const relations = referringPrismaRelations(model);
      if (relations.length === 0) return [];
      const lists = relations.filter((relation) => relation.list);
      const select: Record<string, unknown> = Object.fromEntries(relations.filter((relation) => !relation.list).map((relation) => [relation.name, true]));
      if (lists.length > 0) select._count = { select: Object.fromEntries(lists.map((relation) => [relation.name, true])) };
      const row = await tx[delegate].findUnique({ where: { [keyColumn]: id }, select });
      if (!row) return [];
      return relations
        .filter((relation) => (relation.list ? Number(row._count?.[relation.name] ?? 0) > 0 : row[relation.name] != null))
        .map((relation) => relation.name);
    },
  };
}

/** One record's audited write that can leave an Undo behind (see undoableWrite in lib/crud/undo.ts). */
export function undoablePrismaWrite<T>(prisma: any, request: ${UndoableWrite}<any, T>): Promise<{ result: T; undo: ${UndoTicket} | null }> {
  return ${undoableWrite}(
    request,
    (work) => ${withAuditEvents}(prisma, request.audit, work${dialect === "sqlite" ? "" : ", request.undoable ? REVERSAL_TRANSACTION : undefined"}),
    (tx) => prismaUndoState(tx, request.model),
  );
}

/** Redeems an Undo for \`actor\` (see redeemUndo in lib/crud/undo.ts). */
export function redeemPrismaUndo(prisma: any, id: string, actor: string | null): Promise<${ReversalOutcome}> {
  return ${redeemUndo}(id, actor, (request) => reversePrismaChange(prisma, request));
}

/**
 * Reverses one change of one record (see reverseChange). \`prisma\` is the project's PrismaClient,
 * reached by delegate name, so it is typed loosely here like the generated handlers' casts.
 */
export function reversePrismaChange(prisma: any, request: ${ReversalRequest}): Promise<${ReversalOutcome}> {
  const delegate = delegateOf(request.model);
  const storeFor = (tx: any): ${ReversalStore} => ({
    ...prismaUndoState(tx, request.model),
    update: (keyColumn, id, values) => tx[delegate].update({ where: { [keyColumn]: id }, data: values }),
    remove: async (keyColumn, id) => {
      await tx[delegate].delete({ where: { [keyColumn]: id } });
    },
    insert: (_keyColumn, values) => tx[delegate].create({ data: values }),
    referenceExists: async (model, column, value) =>
      (await tx[delegateOf(model)].findFirst({ where: { [column]: value }, select: { [column]: true } })) !== null,
  });

  return ${reverseChange}(request, {
    transaction: (audit, work) => ${auditedTransaction}(prisma, audit, (tx: any) => work(storeFor(tx))${dialect === "sqlite" ? "" : ", REVERSAL_TRANSACTION"}),
    describeError: ${describePrismaError},
  });
}
`;

export default writePrismaReversals;
