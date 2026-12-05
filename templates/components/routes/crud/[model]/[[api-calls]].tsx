import { code, imp } from "ts-poet";

const useParams = imp("useParams@next/navigation")
const useSearchParams = imp("useSearchParams@next/navigation")
const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const useCrudDelete = imp("useCrudDelete@@/query/hooks/use-crud")
const useCrudList = imp("useCrudList@@/query/hooks/use-crud")
const emptyFilterGroup = imp("emptyFilterGroup@@/lib/crud/resolve-filters")
const toFilterGroup = imp("toFilterGroup@@/lib/crud/resolve-filters")
const useSchemas = imp("useSchemas@@/query/hooks/use-schemas")
const buildExportSchema = imp("buildExportSchema@@/lib/export/columns")
const findExportSource = imp("findExportSource@@/lib/export/columns")
const selectExportColumns = imp("selectExportColumns@@/lib/export/columns")
const ExportColumn = imp("t:ExportColumn@@/lib/export/columns")

export const writeCrudListApiCalls = () => code`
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

  // The table's columns are the model's visible export columns (lib/export/columns.ts), so the
  // columns an export calls "visible" are exactly the ones shown here.
  const { data: schemaData } = ${useSchemas}();
  const columns: ${ExportColumn}[] = ${useMemo}(() => {
    if (!schemaData) return [];
    const source = ${findExportSource}(${buildExportSchema}(schemaData), model);
    return source ? ${selectExportColumns}(source, "visible") : [];
  }, [schemaData, model]);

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
  };
}
`.toString({ prefix: '"use client";' });

export default writeCrudListApiCalls;
