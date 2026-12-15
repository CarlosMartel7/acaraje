import { code, imp } from "ts-poet";

const Kysely = imp("t:Kysely@kysely");
const duplicateRecord = imp("duplicateRecord@@/lib/crud/duplicate-records");
const DuplicateOutcome = imp("t:DuplicateOutcome@@/lib/crud/duplicate-records");
const DuplicateStore = imp("t:DuplicateStore@@/lib/crud/duplicate-records");
const AuditContext = imp("t:AuditContext@@/lib/audit/context");
const prepareAuditContext = imp("prepareAuditContext@@/lib/audit/context");
const openAuditContext = imp("openAuditContext@@/lib/audit/context");
const closeAuditContext = imp("closeAuditContext@@/lib/audit/context");

// Written to lib/crud/kysely-duplication.ts for orm "pure-sql": the duplication workflow
// (lib/crud/duplicate-records.ts) over Kysely, in one transaction.
const writeKyselyDuplication = () => code`
export type DuplicationDialect = "postgresql" | "mysql" | "sqlite";

export interface KyselyDuplicationOptions {
  /** The model's table (pure-SQL models are named after their tables). */
  model: string;
  sourceId: string;
  request: unknown;
  dialect: DuplicationDialect;
  /** Carried to the audit triggers: who duplicates, as a Duplicate. */
  audit: ${AuditContext};
}

function isPlainObject(value: unknown): boolean {
  return Array.isArray(value) || (!!value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype);
}

/** SQLite drivers bind only numbers, strings, bigints, buffers and null; MySQL needs JSON as text. */
export function bindable(values: Record<string, unknown>, dialect: DuplicationDialect): Record<string, unknown> {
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

/**
 * Constraint errors of the PostgreSQL (pg), MySQL (mysql2) and SQLite drivers. The detail names
 * only the columns involved: the drivers' own text also quotes row values
 * ('Key (code)=(SUMMER) already exists.'), which stay out of responses.
 */
export function describeKyselyError(err: unknown): { kind: "unique" | "reference"; detail?: string } | null {
  const e = (err ?? {}) as { code?: unknown; errno?: unknown; message?: unknown; detail?: unknown };
  const message = typeof e.message === "string" ? e.message : "";
  // pg: 'Key (a, b)=(1, 2) already exists.' / 'Key (a)=(1) is not present in table "T".'
  const pgColumns = typeof e.detail === "string" ? e.detail.match(/^Key \\(([^)]+)\\)=/)?.[1] : undefined;
  // SQLite: 'UNIQUE constraint failed: T.a, T.b'
  const sqliteUnique = message.match(/UNIQUE constraint failed: (.+)$/);
  const sqliteColumns = sqliteUnique?.[1]
    .split(",")
    .map((column) => column.trim().split(".").pop())
    .join(", ");
  const columns = pgColumns ?? sqliteColumns;
  if (e.code === "23505" || e.errno === 1062 || e.code === "ER_DUP_ENTRY" || sqliteUnique) {
    return { kind: "unique", ...(columns ? { detail: columns } : {}) };
  }
  if (e.code === "23503" || e.errno === 1452 || e.code === "ER_NO_REFERENCED_ROW_2" || /FOREIGN KEY constraint failed/.test(message)) {
    return { kind: "reference", ...(pgColumns ? { detail: pgColumns } : {}) };
  }
  return null;
}

export function duplicateKyselyRecord(db: ${Kysely}<any>, options: KyselyDuplicationOptions): Promise<${DuplicateOutcome}> {
  const { dialect, model } = options;
  const storeFor = (trx: ${Kysely}<any>): ${DuplicateStore} => ({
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
  });

  return ${duplicateRecord}({
    model,
    sourceId: options.sourceId,
    request: options.request,
    transaction: async (work) => {
      const prepared = await ${prepareAuditContext}(db, options.audit);
      return db.transaction().execute(async (trx) => {
        const audited = await ${openAuditContext}(trx, prepared);
        const outcome = await work(storeFor(trx));
        await ${closeAuditContext}(trx, audited);
        return outcome;
      });
    },
    describeError: describeKyselyError,
  });
}
`;

export default writeKyselyDuplication;
