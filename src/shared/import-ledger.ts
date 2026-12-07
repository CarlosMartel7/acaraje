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
// so it never becomes a CRUD table, a seeder target or a schema change for update-schema. Only the
// genuine ledger is left out, recognized by its table and columns, not by its name alone: a
// project model that merely takes the name stays project data, and Data Import is turned off with
// the reason (see importLedgerCollision) rather than writing its ledger into that model's table.

/** The ledger's table name, in every database. */
export const IMPORT_LEDGER_TABLE = "acaraje_import_batches";

/** The model a Prisma schema declares the ledger table with. */
export const IMPORT_LEDGER_PRISMA_MODEL = "AcarajeImportBatch";

/** The ledger's Prisma fields (see prismaLedgerModel). */
const LEDGER_PRISMA_FIELDS = ["id", "model", "outcome", "createdAt"];

/** The ledger table's columns, as pure-SQL panels create it (templates/lib/import/ledger.ts). */
const LEDGER_TABLE_COLUMNS = ["id", "model", "outcome", "created_at"];

const sameNames = (names: string[], expected: string[]) =>
  names.length === expected.length && expected.every((name) => names.includes(name));

/**
 * Whether a Prisma model is the ledger: named AcarajeImportBatch, mapped to the ledger table, with
 * exactly the ledger's fields.
 */
export function isPrismaImportLedger(model: { name: string; mapName?: string; fieldNames: string[] }): boolean {
  return (
    model.name === IMPORT_LEDGER_PRISMA_MODEL &&
    model.mapName === IMPORT_LEDGER_TABLE &&
    sameNames(model.fieldNames, LEDGER_PRISMA_FIELDS)
  );
}

/** Whether a SQL table is the ledger: the ledger table's name, with exactly the ledger's columns. */
export function isSqlImportLedger(table: { name: string; columnNames: string[] }): boolean {
  return table.name.toLowerCase() === IMPORT_LEDGER_TABLE && sameNames(table.columnNames, LEDGER_TABLE_COLUMNS);
}

/**
 * Why Data Import can't keep its ledger next to this schema's models, or null. A model the parser
 * kept that takes the ledger's model name or table is project data: the ledger would read and
 * write that model's table. The reason names the model and how to free the name.
 */
export function importLedgerCollision(
  models: { name: string; mapName?: string }[],
  orm: "prisma" | "pure-sql",
): string | null {
  const taken = models.find(
    (m) => m.name === IMPORT_LEDGER_PRISMA_MODEL || (m.mapName ?? m.name).toLowerCase() === IMPORT_LEDGER_TABLE,
  );
  if (!taken) return null;
  return orm === "prisma"
    ? `The schema's model ${taken.name} isn't Data Import's ledger, but takes its name (model ${IMPORT_LEDGER_PRISMA_MODEL}, table ${IMPORT_LEDGER_TABLE}). Rename that model, keeping its table with @@map if needed, to turn Data Import on`
    : `The schema's table ${taken.name} isn't Data Import's ledger, but takes its table name (${IMPORT_LEDGER_TABLE}). Rename that table to turn Data Import on`;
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
