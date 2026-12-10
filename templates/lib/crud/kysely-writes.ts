import { code, imp } from "ts-poet";

const Kysely = imp("t:Kysely@kysely");

type SqlDialect = "postgresql" | "mysql" | "sqlite";

// The returned record's lookup on MySQL: after a write, the record is read back by its key. The
// panel's routes key records by an `id` column (as they look them up), so that is the key here too.
const KEY = "id";

/**
 * lib/crud/kysely-writes.ts in a pure-SQL panel: creating and updating one record and answering
 * with it as stored. PostgreSQL and SQLite return the record from the write itself (RETURNING);
 * MySQL has no RETURNING, so the record is read back in the same transaction, by the key the
 * insert was given or the auto-increment key it generated.
 */
const writeKyselyWrites = (dialect: SqlDialect) => {
  if (dialect !== "mysql") {
    return code`
/** Inserts one record into \`table\` and answers with it as stored. */
export function insertRecord(db: ${Kysely}<any>, table: string, values: Record<string, unknown>): Promise<Record<string, unknown>> {
  return db.insertInto(table).values(values).returningAll().executeTakeFirstOrThrow();
}

/** Updates the record keyed \`id\` and answers with it as stored; fails when there's no such record. */
export function updateRecord(db: ${Kysely}<any>, table: string, id: unknown, values: Record<string, unknown>): Promise<Record<string, unknown>> {
  return db.updateTable(table).set(values).where(${JSON.stringify(KEY)}, "=", id).returningAll().executeTakeFirstOrThrow();
}
`;
  }
  return code`
const KEY = ${JSON.stringify(KEY)};

// MySQL has no RETURNING: the record is read back by its key. Callers run inside a transaction
// (the panel's audit context), so the read sees exactly what the write left.
function readBack(db: ${Kysely}<any>, table: string, key: unknown): Promise<Record<string, unknown>> {
  return db.selectFrom(table).selectAll().where(KEY, "=", key).executeTakeFirstOrThrow();
}

/** Inserts one record into \`table\` and answers with it as stored. */
export async function insertRecord(db: ${Kysely}<any>, table: string, values: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await db.insertInto(table).values(values).executeTakeFirst();
  // The key the insert was given, or the one auto-increment generated (a bigint from the driver).
  const generated = result.insertId !== undefined && result.insertId > BigInt(0) ? result.insertId : undefined;
  const key = values[KEY] ?? (generated === undefined ? undefined : Number.isSafeInteger(Number(generated)) ? Number(generated) : generated.toString());
  if (key === undefined) throw new Error("The new record's key isn't known: give it an " + KEY + " or make " + KEY + " auto-increment");
  return readBack(db, table, key);
}

/** Updates the record keyed \`id\` and answers with it as stored; fails when there's no such record. */
export async function updateRecord(db: ${Kysely}<any>, table: string, id: unknown, values: Record<string, unknown>): Promise<Record<string, unknown>> {
  await db.updateTable(table).set(values).where(KEY, "=", id).execute();
  // MySQL counts only the rows a write changed, so the read decides whether the record exists.
  return readBack(db, table, values[KEY] ?? id);
}
`;
};

export default writeKyselyWrites;
