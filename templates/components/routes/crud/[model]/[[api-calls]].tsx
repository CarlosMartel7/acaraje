import { code, imp } from "ts-poet";

const useParams = imp("useParams@next/navigation")
const useSearchParams = imp("useSearchParams@next/navigation")
const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const useCrudDelete = imp("useCrudDelete@@/query/hooks/use-crud")
const useCrudList = imp("useCrudList@@/query/hooks/use-crud")
const notify = imp("notify@@/lib/notify")
const ToastOutcome = imp("t:ToastOutcome@@/lib/notify")
const CRUD_DELETE_ALL_SENTINEL = imp("CRUD_DELETE_ALL_SENTINEL@@/components/routes/crud/[model]/delete-modal")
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

  // One toast per confirmed delete. Bulk deletes report the count the API confirms; fewer than
  // requested means the rest no longer existed. On failure the confirmation stays open.
  const handleDelete = async () => {
    if (deleteIds.length === 0) return;
    const all = deleteIds.length === 1 && deleteIds[0] === ${CRUD_DELETE_ALL_SENTINEL};
    const requested = all ? null : deleteIds.length;
    const records = (n: number) => \`\${n.toLocaleString()} \${n === 1 ? "record" : "records"}\`;
    try {
      await ${notify}.track(deleteMutation.mutateAsync(deleteIds), {
        loading: requested === 1 ? "Deleting record…" : "Deleting records…",
        success: (result: unknown): ${ToastOutcome} => {
          if (requested === 1) return "Record deleted";
          const deleted = (result as { deleted?: unknown } | undefined)?.deleted;
          if (typeof deleted !== "number") return all ? \`All \${model} records deleted\` : \`\${records(requested!)} deleted\`;
          if (requested !== null && deleted < requested) {
            const missing = requested - deleted;
            return {
              kind: "alert",
              title: \`Deleted \${deleted.toLocaleString()} of \${records(requested)}\`,
              description: \`\${missing === 1 ? "The other one" : \`The other \${missing.toLocaleString()}\`} no longer existed.\`,
            };
          }
          return \`\${records(deleted)} deleted\`;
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
