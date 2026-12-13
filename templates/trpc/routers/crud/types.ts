import { code, imp } from "ts-poet";

const DuplicateOutcome = imp("t:DuplicateOutcome@@/lib/crud/duplicate-records");
const BulkPreviewResult = imp("t:BulkPreviewResult@@/lib/crud/bulk-records");
const BulkCommitResult = imp("t:BulkCommitResult@@/lib/crud/bulk-records");
const UndoTicket = imp("t:UndoTicket@@/lib/crud/undo");

// Written to server/trpc/routers/crud/types.ts. Every generated server/trpc/routers/crud/models/
// <Model>.ts implements this — the prisma and kysely flavors only differ in how they do it.
export const writeCrudTypes = () => code`
export interface CrudListInput {
  page: number;
  pageSize: number;
  search: string;
  filters?: Crud.FilterInput;
  sortField?: string;
  sortOrder?: Crud.SortOrder;
}

/**
 * Receives a single-record write's Undo ticket (null when it can't be undone). Passing one is how
 * a caller offers Undo; without it nothing is kept. A protected handler file written before Undo
 * existed ignores it, and its writes are simply never undoable.
 */
export type UndoReceiver = (ticket: ${UndoTicket} | null) => void;

export interface CrudHandlers {
  list(input: CrudListInput): Promise<Crud.PageData>;
  get(id: string): Promise<Crud.RecordRow>;
  create(data: Record<string, unknown>, onUndo?: UndoReceiver): Promise<Crud.RecordRow>;
  update(id: string, data: Record<string, unknown>, onUndo?: UndoReceiver): Promise<Crud.RecordRow>;
  delete(id: string, onUndo?: UndoReceiver): Promise<{ success: true }>;
  deleteMany(ids: string[]): Promise<{ success: true; deleted: number }>;
  deleteAll(): Promise<{ success: true; deleted: number }>;
  options(page: number, search: string): Promise<Crud.OptionsPage>;
  /** Optional so a protected handler file written before duplication existed still satisfies it. */
  duplicate?(id: string, request: unknown): Promise<${DuplicateOutcome}>;
  /** Bulk Update's read-only review (lib/crud/bulk-records.ts). Optional so a protected handler
   *  file written before Bulk Update existed still satisfies it. */
  bulkPreview?(request: unknown): Promise<${BulkPreviewResult}>;
  /** Bulk Update's confirmed write of a reviewed change, all or nothing. Optional like bulkPreview. */
  bulkUpdate?(request: unknown): Promise<${BulkCommitResult}>;
}
`;

export default writeCrudTypes;
