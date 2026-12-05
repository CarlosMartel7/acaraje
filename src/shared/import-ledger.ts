// The import ledger: one row per committed Data Import, written in the same database transaction
// as the imported records. A confirmed import is retried with the same request id, and the ledger
// row is what lets the retry return the original outcome instead of creating the batch twice.
//
// It is a table in the project's own database, because nothing else can commit atomically with
// the records. Pure-SQL panels create it themselves on first use (nothing manages their schema but
// schema.sql, which Acaraje only reads). Prisma panels can't: `prisma db push` drops tables its
// schema doesn't declare, and `acaraje update schema` would see the database as out of sync for
// good. So Prisma projects declare the ledger as a model (see `prismaLedgerModel`), and the panel
// asks for it before its first import.
//
// Either way the ledger is the panel's bookkeeping, not project data: both parsers leave it out,
// so it never becomes a CRUD table, a seeder target or a schema change for update-schema.

/** The ledger's table name, in every database. */
export const IMPORT_LEDGER_TABLE = "acaraje_import_batches";

/** The model a Prisma schema declares the ledger table with. */
export const IMPORT_LEDGER_PRISMA_MODEL = "AcarajeImportBatch";

/** Whether a parsed model or table is the ledger, which the panel never treats as project data. */
export function isImportLedger(name: string): boolean {
  return name === IMPORT_LEDGER_PRISMA_MODEL || name.toLowerCase() === IMPORT_LEDGER_TABLE;
}

/**
 * The Prisma model a project adds to declare the ledger, for its datasource provider. The outcome
 * of a large import (every skipped row number) can outgrow MySQL's default VARCHAR(191) for
 * String, so MySQL stores it as MEDIUMTEXT; the other providers' String is already unbounded text.
 */
export function prismaLedgerModel(provider: string): string {
  const outcomeType = provider === "mysql" ? "String   @db.MediumText" : "String";
  return [
    "/// Acaraje Data Import: one row per committed import, so a retried import returns its",
    "/// original result instead of creating the records twice.",
    `model ${IMPORT_LEDGER_PRISMA_MODEL} {`,
    "  id        String   @id",
    "  model     String",
    `  outcome   ${outcomeType}`,
    '  createdAt DateTime @default(now()) @map("created_at")',
    "",
    `  @@map("${IMPORT_LEDGER_TABLE}")`,
    "}",
  ].join("\n");
}
