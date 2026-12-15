import { code, imp } from "ts-poet";
import { DbProvider } from "../../config/docker-compose.yml";
import { IMPORT_LEDGER_PRISMA_MODEL, IMPORT_LEDGER_TABLE, prismaLedgerModel } from "../../../src/shared/import-ledger";

const prisma = imp("prisma@@/lib/prisma");
const db = imp("db@@/lib/db");
const Transaction = imp("t:Transaction@kysely");
const sql = imp("sql@kysely");
const AuditContext = imp("t:AuditContext@@/lib/audit/context");
const prepareAuditContext = imp("prepareAuditContext@@/lib/audit/context");
const auditedTransaction = imp("auditedTransaction@@/lib/audit/context");
const openAuditContext = imp("openAuditContext@@/lib/audit/context");
const closeAuditContext = imp("closeAuditContext@@/lib/audit/context");

// What both flavors of lib/import/ledger.ts share: the request id format, the result of running a
// batch, and the error for a request id reused for another table.
const shared = code`
/**
 * A confirmed import's request id. The panel generates one per confirmation and sends the same id
 * on every retry of it; anything else is refused before it reaches the database.
 */
export function isImportRequestId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9-]{8,64}$/.test(value);
}

/** The outcome of a confirmed import: committed now, or replayed from an earlier commit. */
export interface ImportBatchResult<T> {
  /** True when the request had already committed and nothing was written this time. */
  replayed: boolean;
  outcome: T;
}

/** A request id already committed for a different table. */
export class ImportRequestConflictError extends Error {
  constructor(requestId: string, model: string) {
    super(\`Import request \${requestId} was already used for \${model}\`);
    this.name = "ImportRequestConflictError";
  }
}

function replay<T>(batch: { model: string; outcome: T }, requestId: string, model: string): ImportBatchResult<T> {
  if (batch.model !== model) throw new ImportRequestConflictError(requestId, batch.model);
  return { replayed: true, outcome: batch.outcome };
}
`;

/**
 * "@/lib/import/ledger": runs a confirmed import exactly once. The records and the import's outcome
 * are committed in one transaction, together with a ledger row keyed by the request id, so a retry
 * of a committed request (after a dropped response, or a second click) returns the original
 * outcome instead of creating the records again. See src/shared/import-ledger.ts for where the
 * ledger table lives in each kind of project.
 *
 * The ledger row is inserted first, inside the transaction. A concurrent confirmation of the same
 * request blocks on that row (PostgreSQL, MySQL) or on the database's write lock (SQLite) until
 * the first one commits or rolls back. Either way at most one of them commits, and the one that
 * fails reads the committed outcome back.
 */
export const writeImportLedger = (orm: "prisma" | "pure-sql", dbProvider: DbProvider | string) => {
  if (orm === "prisma") {
    const delegate = IMPORT_LEDGER_PRISMA_MODEL.charAt(0).toLowerCase() + IMPORT_LEDGER_PRISMA_MODEL.slice(1);
    return code`
${shared}

/** The model schema.prisma declares the ledger with; imports are unavailable until it does. */
export const IMPORT_LEDGER_SETUP = ${JSON.stringify(prismaLedgerModel(dbProvider))};

/** Long enough to create the largest allowed import row by row (Prisma's default is 5 seconds). */
const TRANSACTION_TIMEOUT_MS = 5 * 60 * 1000;

/** The client a batch writes through: Prisma Client inside the import's transaction. */
export type ImportTransaction = Omit<typeof ${prisma}, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;

/** Thrown when the project's Prisma schema doesn't declare the ledger model yet. */
export class ImportLedgerMissingError extends Error {
  setup = IMPORT_LEDGER_SETUP;
  constructor() {
    super(
      "Data Import needs the ${IMPORT_LEDGER_PRISMA_MODEL} model in your Prisma schema, so a retried import can't create its records twice. Add it, then run your migration (npm run db:push) and npm run db:generate.",
    );
    this.name = "ImportLedgerMissingError";
  }
}

function ledgerOf(client: unknown): any {
  return (client as any)?.${delegate};
}

/** Whether Prisma Client was generated from a schema that declares the ledger model. */
export function importLedgerReady(): boolean {
  return typeof ledgerOf(${prisma})?.findUnique === "function";
}

/** The model to add to schema.prisma before the first import, or null once Prisma Client has it. */
export function importLedgerSetup(): string | null {
  return importLedgerReady() ? null : IMPORT_LEDGER_SETUP;
}

/** A committed import, by request id. */
export async function findImportBatch<T>(requestId: string): Promise<{ model: string; outcome: T } | null> {
  if (!importLedgerReady()) throw new ImportLedgerMissingError();
  const row = await ledgerOf(${prisma}).findUnique({ where: { id: requestId }, select: { model: true, outcome: true } });
  return row ? { model: row.model, outcome: JSON.parse(row.outcome) as T } : null;
}

/**
 * Runs \`work\` (which writes the records through the given transaction client and returns the
 * outcome) once for \`requestId\`. Nothing is committed if \`work\` throws.
 */
export async function runImportBatch<T>(
  requestId: string,
  model: string,
  work: (tx: ImportTransaction) => Promise<T>,
  audit?: ${AuditContext},
): Promise<ImportBatchResult<T>> {
  const earlier = await findImportBatch<T>(requestId);
  if (earlier) return replay(earlier, requestId, model);

  try {
    const outcome = await ${auditedTransaction}(
      ${prisma},
      audit ?? null,
      async (tx: ImportTransaction) => {
        await ledgerOf(tx).create({ data: { id: requestId, model, outcome: "null" } });
        const result = await work(tx);
        await ledgerOf(tx).update({ where: { id: requestId }, data: { outcome: JSON.stringify(result) } });
        return result;
      },
      { maxWait: 10_000, timeout: TRANSACTION_TIMEOUT_MS },
    );
    return { replayed: false, outcome };
  } catch (err) {
    // A concurrent confirmation of the same request may have committed while this one waited.
    const committed = await findImportBatch<T>(requestId).catch(() => null);
    if (committed) return replay(committed, requestId, model);
    throw err;
  }
}
`;
  }

  // MySQL's TEXT holds 64 KB, which the outcome of a large import (every skipped row) can outgrow.
  const outcomeType = dbProvider === "mysql" ? code`${sql}\`mediumtext\`` : code`"text"`;
  return code`
${shared}

const LEDGER_TABLE = ${JSON.stringify(IMPORT_LEDGER_TABLE)};

/** The client a batch writes through: the Kysely transaction of the import. */
export type ImportTransaction = ${Transaction}<any>;

/** Pure-SQL panels need no setup: the ledger table is created on first use. */
export function importLedgerSetup(): string | null {
  return null;
}

let ledgerReady: Promise<void> | null = null;

/**
 * Creates the ledger table the first time an import needs it. It runs before, never inside, an
 * import's transaction: MySQL commits any open transaction when it runs DDL.
 */
export function ensureImportLedger(): Promise<void> {
  if (!ledgerReady) {
    ledgerReady = createLedger().catch((err) => {
      ledgerReady = null;
      throw err;
    });
  }
  return ledgerReady;
}

async function createLedger(): Promise<void> {
  try {
    await ${db}.schema
      .createTable(LEDGER_TABLE)
      .ifNotExists()
      .addColumn("id", "varchar(64)", (col) => col.primaryKey())
      .addColumn("model", "varchar(255)", (col) => col.notNull())
      .addColumn("outcome", ${outcomeType}, (col) => col.notNull())
      .addColumn("created_at", "varchar(32)", (col) => col.notNull())
      .execute();
  } catch (err) {
    // Two servers creating it at once: PostgreSQL can reject the second CREATE TABLE IF NOT
    // EXISTS. All that matters is that the table exists afterwards.
    const exists = await ${db}.selectFrom(LEDGER_TABLE).select("id").limit(1).execute().then(() => true, () => false);
    if (!exists) throw err;
  }
}

/** A committed import, by request id. */
export async function findImportBatch<T>(requestId: string): Promise<{ model: string; outcome: T } | null> {
  await ensureImportLedger();
  const row = await ${db}
    .selectFrom(LEDGER_TABLE)
    .select(["model", "outcome"])
    .where("id", "=", requestId)
    .executeTakeFirst();
  return row ? { model: String(row.model), outcome: JSON.parse(String(row.outcome)) as T } : null;
}

/**
 * Runs \`work\` (which writes the records through the given transaction and returns the outcome)
 * once for \`requestId\`. Nothing is committed if \`work\` throws.
 */
export async function runImportBatch<T>(
  requestId: string,
  model: string,
  work: (trx: ImportTransaction) => Promise<T>,
  audit?: ${AuditContext},
): Promise<ImportBatchResult<T>> {
  const earlier = await findImportBatch<T>(requestId);
  if (earlier) return replay(earlier, requestId, model);

  try {
    // Before the transaction, so its marker is the transaction's first statement.
    const prepared = audit ? await ${prepareAuditContext}(${db}, audit) : null;
    const outcome = await ${db}.transaction().execute(async (trx) => {
      const audited = await ${openAuditContext}(trx, prepared);
      await trx
        .insertInto(LEDGER_TABLE)
        .values({ id: requestId, model, outcome: "null", created_at: new Date().toISOString() })
        .execute();
      const result = await work(trx);
      await trx.updateTable(LEDGER_TABLE).set({ outcome: JSON.stringify(result) }).where("id", "=", requestId).execute();
      await ${closeAuditContext}(trx, audited);
      return result;
    });
    return { replayed: false, outcome };
  } catch (err) {
    // A concurrent confirmation of the same request may have committed while this one waited.
    const committed = await findImportBatch<T>(requestId).catch(() => null);
    if (committed) return replay(committed, requestId, model);
    throw err;
  }
}
`;
};

export default writeImportLedger;
