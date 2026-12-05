import { code, imp } from "ts-poet";

const Kysely = imp("t:Kysely@kysely");
const duplicateRecord = imp("duplicateRecord@@/lib/crud/duplicate-records");
const DuplicateOutcome = imp("t:DuplicateOutcome@@/lib/crud/duplicate-records");
const DuplicateStore = imp("t:DuplicateStore@@/lib/crud/duplicate-records");
const StoredDuplication = imp("t:StoredDuplication@@/lib/crud/duplicate-records");

// Written to lib/crud/kysely-duplication.ts for orm "pure-sql": the duplication workflow
// (lib/crud/duplicate-records.ts) over Kysely, in one transaction.
const writeKyselyDuplication = () => code`
export type DuplicationDialect = "postgresql" | "mysql" | "sqlite";

export interface KyselyDuplicationOptions {
  /** The model's table (pure-SQL models are named after their tables). */
  model: string;
  sourceId: string;
  request: unknown;
  /** The AcarajeDuplications table, or null when the schema doesn't declare it. */
  ledger: { model: string; table: string } | null;
  dialect: DuplicationDialect;
}

function toStored(row: any): ${StoredDuplication} | null {
  return row ? { model: String(row.model), sourceId: String(row.sourceId), outcome: String(row.outcome) } : null;
}

function isPlainObject(value: unknown): boolean {
  return Array.isArray(value) || (!!value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype);
}

/** SQLite drivers bind only numbers, strings, bigints, buffers and null; MySQL needs JSON as text. */
function bindable(values: Record<string, unknown>, dialect: DuplicationDialect): Record<string, unknown> {
  if (dialect === "postgresql") return values;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (isPlainObject(value)) out[key] = JSON.stringify(value);
    else if (dialect === "sqlite" && typeof value === "boolean") out[key] = value ? 1 : 0;
    else if (dialect === "sqlite" && value instanceof Date) out[key] = value.toISOString();
    else out[key] = value;
  }
  return out;
}

/** Constraint errors of the PostgreSQL (pg), MySQL (mysql2) and SQLite drivers. */
export function describeKyselyError(err: unknown): { kind: "unique" | "reference"; detail?: string } | null {
  const e = (err ?? {}) as { code?: unknown; errno?: unknown; message?: unknown; detail?: unknown };
  const message = typeof e.message === "string" ? e.message : "";
  const detail = typeof e.detail === "string" ? e.detail : undefined;
  const sqliteUnique = message.match(/UNIQUE constraint failed: (.+)$/);
  if (e.code === "23505" || e.errno === 1062 || e.code === "ER_DUP_ENTRY" || sqliteUnique) {
    return { kind: "unique", ...(detail ? { detail } : sqliteUnique ? { detail: sqliteUnique[1] } : {}) };
  }
  if (e.code === "23503" || e.errno === 1452 || e.code === "ER_NO_REFERENCED_ROW_2" || /FOREIGN KEY constraint failed/.test(message)) {
    return { kind: "reference", ...(detail ? { detail } : {}) };
  }
  return null;
}

export function duplicateKyselyRecord(db: ${Kysely}<any>, options: KyselyDuplicationOptions): Promise<${DuplicateOutcome}> {
  const { ledger, dialect, model } = options;
  const readOutcome = async (conn: ${Kysely}<any>, confirmation: string) =>
    toStored(
      await conn
        .selectFrom(ledger!.table)
        .select(["model", "sourceId", "outcome"])
        .where("confirmation", "=", confirmation)
        .executeTakeFirst(),
    );

  const storeFor = (trx: ${Kysely}<any>): ${DuplicateStore} => ({
    findOutcome: (confirmation) => readOutcome(trx, confirmation),
    readSource: async (keyColumn, id) =>
      ((await trx.selectFrom(model).selectAll().where(keyColumn, "=", id).executeTakeFirst()) as Record<string, unknown> | undefined) ?? null,
    referenceExists: async (target, column, value) =>
      (await trx.selectFrom(target).select(column).where(column, "=", value).executeTakeFirst()) !== undefined,
    insert: async (values, keyColumn) => {
      const row = bindable(values, dialect);
      if (dialect !== "mysql") {
        return (await trx.insertInto(model).values(row).returningAll().executeTakeFirstOrThrow()) as Record<string, unknown>;
      }
      // MySQL has no RETURNING: an auto-increment key comes back as insertId.
      const result = await trx.insertInto(model).values(row).executeTakeFirst();
      const insertId = Number(result.insertId ?? 0);
      return insertId > 0 ? { [keyColumn]: insertId } : {};
    },
    saveOutcome: async (confirmation, record) => {
      await trx.insertInto(ledger!.table).values({ confirmation, ...record }).execute();
    },
  });

  return ${duplicateRecord}({
    model,
    sourceId: options.sourceId,
    request: options.request,
    ledger,
    transaction: (work) => db.transaction().execute((trx) => work(storeFor(trx))),
    findOutcome: (confirmation) => readOutcome(db, confirmation),
    describeError: describeKyselyError,
  });
}
`;

export default writeKyselyDuplication;
