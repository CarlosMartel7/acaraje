import { code, imp } from "ts-poet";

const Kysely = imp("t:Kysely@kysely");
const reverseChange = imp("reverseChange@@/lib/crud/reversals");
const ReversalRequest = imp("t:ReversalRequest@@/lib/crud/reversals");
const ReversalOutcome = imp("t:ReversalOutcome@@/lib/crud/reversals");
const ReversalStore = imp("t:ReversalStore@@/lib/crud/reversals");
const prepareAuditContext = imp("prepareAuditContext@@/lib/audit/context");
const openAuditContext = imp("openAuditContext@@/lib/audit/context");
const closeAuditContext = imp("closeAuditContext@@/lib/audit/context");
const describeKyselyError = imp("describeKyselyError@@/lib/crud/kysely-duplication");
const bindable = imp("bindable@@/lib/crud/kysely-duplication");
const DuplicationDialect = imp("t:DuplicationDialect@@/lib/crud/kysely-duplication");
const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const withAuditEvents = imp("withAuditEvents@@/lib/audit/context");
const undoableWrite = imp("undoableWrite@@/lib/crud/undo");
const redeemUndo = imp("redeemUndo@@/lib/crud/undo");
const UndoableWrite = imp("t:UndoableWrite@@/lib/crud/undo");
const UndoState = imp("t:UndoState@@/lib/crud/undo");
const UndoTicket = imp("t:UndoTicket@@/lib/crud/undo");

// Written to lib/crud/kysely-reversals.ts for orm "pure-sql": Record Restoration's inverse writes
// (lib/crud/reversals.ts) over Kysely, in one audited transaction.
const writeKyselyReversals = (provider: "postgresql" | "mysql" | "sqlite") => code`
/**
 * The foreign keys through which other tables refer to a record of \`table\`, from the schema's
 * declared relations: each referring table and its column pairs (referring column, referenced column).
 */
export function referringKyselyKeys(table: string): { table: string; pairs: { from: string; to: string }[] }[] {
  return ${parsedSchema}.relations
    .filter((relation) => relation.to === table && (relation.columnPairs ?? []).length > 0)
    .map((relation) => ({ table: relation.from, pairs: relation.columnPairs! }));
}

/** Reads a record of \`table\` and what refers to it, through \`trx\`. */
export function kyselyUndoState(trx: ${Kysely}<any>, table: string, dialect: ${DuplicationDialect}): ${UndoState} {
  return {
    read: async (keyColumn, id) => {
      const query = trx.selectFrom(table).selectAll().where(keyColumn, "=", id);
      // SQLite serializes writes and refuses to write from a stale read snapshot.
      return (await (dialect === "sqlite" ? query : query.forUpdate()).executeTakeFirst()) ?? null;
    },
    referringRelations: async (_keyColumn, _id, record) => {
      const referring: string[] = [];
      for (const key of referringKyselyKeys(table)) {
        if (key.pairs.some((pair) => record[pair.to] === null || record[pair.to] === undefined)) continue;
        let query = trx.selectFrom(key.table).select(key.pairs[0].from);
        for (const pair of key.pairs) query = query.where(pair.from, "=", record[pair.to]);
        if ((await query.limit(1).executeTakeFirst()) !== undefined) referring.push(key.table + " (" + key.pairs.map((pair) => pair.from).join(", ") + ")");
      }
      return referring;
    },
  };
}

/** One record's audited write that can leave an Undo behind (see undoableWrite in lib/crud/undo.ts). */
export function undoableKyselyWrite<T>(db: ${Kysely}<any>, request: ${UndoableWrite}<${Kysely}<any>, T>): Promise<{ result: T; undo: ${UndoTicket} | null }> {
  return ${undoableWrite}(
    request,
    (work) => ${withAuditEvents}(db, request.audit, work),
    (trx) => kyselyUndoState(trx, request.model, ${JSON.stringify(provider)}),
  );
}

/** Redeems an Undo for \`actor\` (see redeemUndo in lib/crud/undo.ts). */
export function redeemKyselyUndo(db: ${Kysely}<any>, id: string, actor: string | null, dialect: ${DuplicationDialect}): Promise<${ReversalOutcome}> {
  return ${redeemUndo}(id, actor, (request) => reverseKyselyChange(db, request, dialect));
}

/** Reverses one change of one record (see reverseChange), in a pure-SQL panel. */
export function reverseKyselyChange(db: ${Kysely}<any>, request: ${ReversalRequest}, dialect: ${DuplicationDialect}): Promise<${ReversalOutcome}> {
  const table = request.model;
  const storeFor = (trx: ${Kysely}<any>): ${ReversalStore} => {
    const state = kyselyUndoState(trx, table, dialect);
    const read = state.read;
    // MySQL has no RETURNING: the record is read back by its key, inside the same transaction.
    const readBack = async (keyColumn: string, id: unknown) => {
      const row = await read(keyColumn, id);
      if (!row) throw new Error("The reversed record couldn't be read back");
      return row;
    };
    return {
      read,
      update: async (keyColumn, id, values) => {
        const query = trx.updateTable(table).set(${bindable}(values, dialect)).where(keyColumn, "=", id);
        if (dialect !== "mysql") return (await query.returningAll().executeTakeFirstOrThrow()) as Record<string, unknown>;
        await query.execute();
        return readBack(keyColumn, id);
      },
      remove: async (keyColumn, id) => {
        await trx.deleteFrom(table).where(keyColumn, "=", id).execute();
      },
      insert: async (keyColumn, values) => {
        const query = trx.insertInto(table).values(${bindable}(values, dialect));
        if (dialect !== "mysql") return (await query.returningAll().executeTakeFirstOrThrow()) as Record<string, unknown>;
        await query.execute();
        return readBack(keyColumn, values[keyColumn]);
      },
      referenceExists: async (target, column, value) =>
        (await trx.selectFrom(target).select(column).where(column, "=", value).executeTakeFirst()) !== undefined,
      referringRelations: state.referringRelations,
    };
  };

  return ${reverseChange}(request, {
    transaction: async (audit, work) => {
      const prepared = await ${prepareAuditContext}(db, audit);
      return db.transaction().execute(async (trx) => {
        const handle = await ${openAuditContext}(trx, prepared);
        const outcome = await work(storeFor(trx));
        await ${closeAuditContext}(trx, handle);
        return outcome;
      });
    },
    describeError: ${describeKyselyError},
  });
}
`;

export default writeKyselyReversals;
