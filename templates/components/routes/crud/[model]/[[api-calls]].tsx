import { code, imp } from "ts-poet";

const useParams = imp("useParams@next/navigation")
const useSearchParams = imp("useSearchParams@next/navigation")
const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const useCrudDelete = imp("useCrudDelete@@/query/hooks/use-crud")
const useCrudDeleteWithUndo = imp("useCrudDeleteWithUndo@@/query/hooks/use-crud")
const useOfferUndo = imp("useOfferUndo@@/components/routes/crud/[model]/undo-toast")
const useCrudList = imp("useCrudList@@/query/hooks/use-crud")
const notify = imp("notify@@/lib/notify")
const deleteOutcome = imp("deleteOutcome@@/components/routes/crud/[model]/delete-outcome")
const CRUD_DELETE_ALL_SENTINEL = imp("CRUD_DELETE_ALL_SENTINEL@@/components/routes/crud/[model]/delete-modal")
const useCrudDuplicate = imp("useCrudDuplicate@@/query/hooks/use-crud")
const useSchemas = imp("useSchemas@@/query/hooks/use-schemas")
const planDuplication = imp("planDuplication@@/lib/crud/duplication")
const recordVersion = imp("recordVersion@@/lib/crud/duplication")
const emptyFilterGroup = imp("emptyFilterGroup@@/lib/crud/resolve-filters")
const toFilterGroup = imp("toFilterGroup@@/lib/crud/resolve-filters")
const buildExportSchema = imp("buildExportSchema@@/lib/export/columns")
const findExportSource = imp("findExportSource@@/lib/export/columns")
const selectExportColumns = imp("selectExportColumns@@/lib/export/columns")
const ExportColumn = imp("t:ExportColumn@@/lib/export/columns")
const modelFieldMappings = imp("modelFieldMappings@@/lib/crud/field-mappings")
const buildBulkSchema = imp("buildBulkSchema@@/lib/crud/bulk-update")
const findBulkModel = imp("findBulkModel@@/lib/crud/bulk-update")

export const writeCrudListApiCalls = () => code`
/** A duplication in progress on one row: the inline confirmation, or the Edit before modal. */
export interface DuplicationState {
  row: Crud.RecordRow;
  copies: string;
  editing: boolean;
}

export default function AcarajeCalls_crud() {
  const params = ${useParams}();
  const searchParams = ${useSearchParams}();
  const model = params.model as string;

  const page = parseInt(searchParams.get("page") || "1");
  const [search, setSearch] = ${useState}(searchParams.get("search") || "");
  const [debouncedSearch, setDebouncedSearch] = ${useState}(search);
  const [deleteIds, setDeleteIds] = ${useState}<string[]>([]);
  const [selectedIds, setSelectedIds] = ${useState}<Set<string>>(new Set());

  const filtersParam = searchParams.get("filters") || "";
  // A filter tree; URLs from before filter groups hold a flat array, which becomes an AND group.
  const filters: Crud.FilterGroup = ${useMemo}(() => {
    if (!filtersParam) return ${emptyFilterGroup}();
    try {
      return ${toFilterGroup}(JSON.parse(filtersParam));
    } catch {
      return ${emptyFilterGroup}();
    }
  }, [filtersParam]);
  const sortField = searchParams.get("sortField") || "";
  const sortOrder: Crud.SortOrder = searchParams.get("sortOrder") === "asc" ? "asc" : "desc";

  const {
    data,
    error: listError,
    refetch,
  } = ${useCrudList}(model, { page, pageSize: 20, search: debouncedSearch, filters, sortField, sortOrder });
  const deleteMutation = ${useCrudDelete}(model);
  // One record's delete offers Undo; deleting several or all doesn't.
  const deleteOneMutation = ${useCrudDeleteWithUndo}(model);
  const offerUndo = ${useOfferUndo}(model);
  const duplicateMutation = ${useCrudDuplicate}(model);
  const { data: schemaData } = ${useSchemas}();

  const modelDef = ${useMemo}(
    () => schemaData?.models?.find((m) => m.name.toLowerCase() === model.toLowerCase()) ?? null,
    [schemaData, model],
  );

  // Null while the schema loads. "unavailable" explains why rows can't be duplicated at all.
  const duplication = ${useMemo}(() => {
    if (!schemaData || !modelDef) return null;
    const plan = ${planDuplication}(schemaData, modelDef.name);
    const unavailable = plan ? null : "This model can't be duplicated";
    return { plan, unavailable, fields: modelDef.fields, enums: schemaData.enums };
  }, [schemaData, modelDef]);

  // Bulk Update's rules for this model (the same derivation the bulk handlers run): which fields
  // the panel offers, or why the model can't be bulk updated. Null while the schema loads.
  const bulk = ${useMemo}(() => (schemaData && modelDef ? ${findBulkModel}(${buildBulkSchema}(schemaData), modelDef.name) : null), [schemaData, modelDef]);

  const [duplicating, setDuplicating] = ${useState}<DuplicationState | null>(null);

  const startDuplicate = (row: Crud.RecordRow) => {
    duplicateMutation.reset();
    setDuplicating({ row, copies: "1", editing: false });
  };

  /** Creates the copies: from the prefill when values is absent (✓), from the edited form otherwise.
   *  The controls stay disabled while the request runs, so one confirmation sends one batch. */
  const confirmDuplicate = async (copies: number, values?: Record<string, unknown>) => {
    if (!duplicating) throw new Error("No duplication in progress");
    const outcome = await duplicateMutation.mutateAsync({
      id: String(duplicating.row.id),
      copies,
      sourceVersion: ${recordVersion}(duplicating.row),
      ...(values ? { values } : {}),
    });
    setDuplicating(null);
    return outcome;
  };

  // The table's columns are the model's visible export columns (lib/export/columns.ts), so the
  // columns an export calls "visible" are exactly the ones shown here.
  const exportSource = ${useMemo}(() => (schemaData ? ${findExportSource}(${buildExportSchema}(schemaData), model) : null), [schemaData, model]);
  const columns: ${ExportColumn}[] = ${useMemo}(() => (exportSource ? ${selectExportColumns}(exportSource, "visible") : []), [exportSource]);
  // Mapped fields (file references, colors) get a compact cell of their own.
  const fieldMappings = ${useMemo}(() => (exportSource ? ${modelFieldMappings}(exportSource.name) : {}), [exportSource]);

  // One toast per delete, worded from what the API confirmed (./delete-outcome.ts), with Undo when
  // one record's delete can be undone. On failure the confirmation stays open.
  const handleDelete = async () => {
    if (deleteIds.length === 0) return;
    const all = deleteIds.length === 1 && deleteIds[0] === ${CRUD_DELETE_ALL_SENTINEL};
    const requested = all ? null : deleteIds.length;
    const work: Promise<{ result: unknown; undo: Parameters<typeof offerUndo>[0] }> =
      requested === 1
        ? deleteOneMutation.mutateAsync(deleteIds[0])
        : deleteMutation.mutateAsync(deleteIds).then((result) => ({ result, undo: null }));
    try {
      await ${notify}.track(work, {
        loading: requested === 1 ? "Deleting record…" : "Deleting records…",
        success: ({ result, undo }) => {
          const outcome = ${deleteOutcome}(requested, result);
          const action = offerUndo(undo);
          return action ? { ...(typeof outcome === "string" ? { title: outcome } : outcome), action } : outcome;
        },
        // The route's error text can be a raw database message, so it stays out of the toast.
        error: { title: requested === 1 ? "Couldn't delete the record" : "Couldn't delete the records", description: "The server reported an error. Try again." },
      });
    } catch {
      return;
    }
    setDeleteIds([]);
    setSelectedIds(new Set());
  };

  return {
    handleDelete,
    data: data ?? null,
    columns,
    fieldMappings,
    deleteIds,
    selectedIds,
    deleteLoading: deleteMutation.isPending || deleteOneMutation.isPending,
    error: listError ? listError.message : null,
    setSearch,
    setDebouncedSearch,
    setSelectedIds,
    setDeleteIds,
    search,
    debouncedSearch,
    model,
    page,
    fetchData: () => refetch(),
    filters,
    sortField,
    sortOrder,
    duplication,
    duplicating,
    setDuplicating,
    startDuplicate,
    confirmDuplicate,
    duplicateLoading: duplicateMutation.isPending,
    duplicateError: duplicateMutation.error ? (duplicateMutation.error as Error).message : null,
    bulk,
  };
}
`.toString({ prefix: '"use client";' });

export default writeCrudListApiCalls;
