import { code, imp } from "ts-poet";

const ExportColumn = imp("t:ExportColumn@@/lib/export/columns");
const ExportByteBudget = imp("ExportByteBudget@@/lib/export/budget");
const valueBytes = imp("valueBytes@@/lib/export/budget");
const rowLimitError = imp("rowLimitError@@/lib/export/request");

// Written to lib/export/read.ts: reads an export's rows in batches, counting every value against the
// byte budget as it arrives, so an export over the budget stops reading at the batch that passes it.
// Both ORM adapters call it inside one snapshot transaction, with a total read order, so batches
// can't skip or repeat a record.
const writeExportRead = () => code`
/** The first batch is one row: its size says how many more fit the budget. */
const FIRST_BATCH_ROWS = 1;
/** Batches grow at most this many times over, so one surprisingly large row costs little. */
const BATCH_GROWTH = 4;
/** The most rows one batch asks for, however small the rows are. */
export const MAX_BATCH_ROWS = 1000;

/** Reads 'size' rows starting at 'offset', in the export's read order. */
export type ReadBatch = (offset: number, size: number) => Promise<Record<string, unknown>[]>;

/**
 * Every row 'readBatch' returns, read batch by batch. Each value is counted against 'maxBytes' as
 * it arrives (byte-limit as soon as the total passes it), and the next batch is sized from the
 * budget left and the largest row seen, so the read stops close to the budget instead of after
 * loading everything. More than 'limit' rows is refused (row-limit); one row past it is read to tell.
 */
export async function readExportRows(
  readBatch: ReadBatch,
  columns: ${ExportColumn}[],
  options: { limit: number; maxBytes: number },
): Promise<Record<string, unknown>[]> {
  const budget = new ${ExportByteBudget}(options.maxBytes);
  const rows: Record<string, unknown>[] = [];
  let largestRow = 1;
  let size = FIRST_BATCH_ROWS;
  for (;;) {
    const wanted = Math.min(size, options.limit + 1 - rows.length);
    const batch = await readBatch(rows.length, wanted);
    for (const row of batch) {
      let bytes = 0;
      for (const column of columns) bytes += ${valueBytes}(row[column.key]);
      budget.spend(bytes);
      largestRow = Math.max(largestRow, bytes);
      rows.push(row);
    }
    if (rows.length > options.limit) throw ${rowLimitError}(rows.length, options.limit);
    if (batch.length < wanted) return rows;
    const fit = Math.floor(budget.remaining / largestRow);
    size = Math.max(1, Math.min(fit, size * BATCH_GROWTH, MAX_BATCH_ROWS));
  }
}
`;

export default writeExportRead;
