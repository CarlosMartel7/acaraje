import { code, imp } from "ts-poet";

const useParams = imp("useParams@next/navigation")
const useSearchParams = imp("useSearchParams@next/navigation")
const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const useCrudDelete = imp("useCrudDelete@@/query/hooks/use-crud")
const useCrudList = imp("useCrudList@@/query/hooks/use-crud")
const useCrudDuplicate = imp("useCrudDuplicate@@/query/hooks/use-crud")
const useSchemas = imp("useSchemas@@/query/hooks/use-schemas")
const planDuplication = imp("planDuplication@@/lib/crud/duplication")
const duplicationLedgerModel = imp("duplicationLedgerModel@@/lib/crud/duplication")
const recordVersion = imp("recordVersion@@/lib/crud/duplication")
const DUPLICATION_LEDGER = imp("DUPLICATION_LEDGER@@/lib/crud/duplication")
const emptyFilterGroup = imp("emptyFilterGroup@@/lib/crud/resolve-filters")
const toFilterGroup = imp("toFilterGroup@@/lib/crud/resolve-filters")

export const writeCrudListApiCalls = () => code`
/** A duplication in progress on one row. The confirmation is chosen when it starts, so retrying the
 *  same confirmation never creates the batch twice, and starting again makes a new batch. */
export interface DuplicationState {
  row: Crud.RecordRow;
  copies: string;
  confirmation: string;
  editing: boolean;
}

function newConfirmation(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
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
    const ledger = ${duplicationLedgerModel}(schemaData);
    const unavailable = !plan
      ? "This model can't be duplicated"
      : !ledger
        ? \`Duplication needs the \${${DUPLICATION_LEDGER}} table: add it to your schema (see the Acaraje README), migrate, and run acaraje update-schema.\`
        : ledger === modelDef.name
          ? "Duplication records can't be duplicated"
          : null;
    return { plan, unavailable, fields: modelDef.fields, enums: schemaData.enums };
  }, [schemaData, modelDef]);

  const [duplicating, setDuplicating] = ${useState}<DuplicationState | null>(null);

  const startDuplicate = (row: Crud.RecordRow) => {
    duplicateMutation.reset();
    setDuplicating({ row, copies: "1", confirmation: newConfirmation(), editing: false });
  };

  /** Sends the confirmation: the prefill when values is absent (✓), the edited form otherwise. */
  const confirmDuplicate = async (copies: number, values?: Record<string, unknown>) => {
    if (!duplicating) throw new Error("No duplication in progress");
    const outcome = await duplicateMutation.mutateAsync({
      id: String(duplicating.row.id),
      confirmation: duplicating.confirmation,
      copies,
      sourceVersion: ${recordVersion}(duplicating.row),
      ...(values ? { values } : {}),
    });
    setDuplicating(null);
    return outcome;
  };

  const columns = ${useMemo}(() => {
    if (!data?.records?.length) return [];
    return Object.keys(data.records[0])
      .filter((k) => k !== "passwordHash")
      .slice(0, 8);
  }, [data]);

  const handleDelete = async () => {
    if (deleteIds.length === 0) return;
    await deleteMutation.mutateAsync(deleteIds);
    setDeleteIds([]);
    setSelectedIds(new Set());
  };

  return {
    handleDelete,
    data: data ?? null,
    columns,
    deleteIds,
    selectedIds,
    deleteLoading: deleteMutation.isPending,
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
  };
}
`.toString({ prefix: '"use client";' });

export default writeCrudListApiCalls;
