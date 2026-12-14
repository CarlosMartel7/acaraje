import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react")
const useState = imp("useState@react")
const useMemo = imp("useMemo@react")
const Link = imp("Link=next/link")
const Plus = imp("Plus@lucide-react")
const Upload = imp("Upload@lucide-react")
const Search = imp("Search@lucide-react")
const Trash2 = imp("Trash2@lucide-react")
const Pencil = imp("Pencil@lucide-react")
const ChevronLeft = imp("ChevronLeft@lucide-react")
const ChevronRight = imp("ChevronRight@lucide-react")
const AlertCircle = imp("AlertCircle@lucide-react")
const Loader2 = imp("Loader2@lucide-react")
const RefreshCw = imp("RefreshCw@lucide-react")
const Copy = imp("Copy@lucide-react")
const CopyPlus = imp("CopyPlus@lucide-react")
const Check = imp("Check@lucide-react")
const X = imp("X@lucide-react")
const Download = imp("Download@lucide-react")
const notify = imp("notify@@/lib/notify")
const ColumnDef = imp("t:ColumnDef@@tanstack/react-table")
const RowSelectionState = imp("t:RowSelectionState@@tanstack/react-table")
const flexRender = imp("flexRender@@tanstack/react-table")
const rowSelectionFeature = imp("rowSelectionFeature@@tanstack/react-table")
const tableFeatures = imp("tableFeatures@@tanstack/react-table")
const useTable = imp("useTable@@tanstack/react-table")
const cn = imp("cn@@/lib/utils")
const acarajePath = imp("acarajePath@@/lib/acaraje-routes")
const Button = imp("Button@@/components/ui/button")
const Checkbox = imp("Checkbox@@/components/ui/checkbox")
const Input = imp("Input@@/components/ui/input")
const Card = imp("Card@@/components/ui/card")
const Skeleton = imp("Skeleton@@/components/ui/skeleton")
const Tooltip = imp("Tooltip@@/components/ui/tooltip")
const TooltipContent = imp("TooltipContent@@/components/ui/tooltip")
const TooltipTrigger = imp("TooltipTrigger@@/components/ui/tooltip")
const directDuplicationIssues = imp("directDuplicationIssues@@/lib/crud/duplication")
const parseCopies = imp("parseCopies@@/lib/crud/duplication")
const MIN_COPIES = imp("MIN_COPIES@@/lib/crud/duplication")
const MAX_COPIES = imp("MAX_COPIES@@/lib/crud/duplication")
const DuplicateModal = imp("DuplicateModal=./duplicate-modal")
const BulkUpdatePanel = imp("BulkUpdatePanel=./bulk-update-panel")
const remainingSelection = imp("remainingSelection@@/lib/crud/bulk-draft")
const PencilLine = imp("PencilLine@lucide-react")
const Table = imp("Table@@/components/ui/table")
const TableBody = imp("TableBody@@/components/ui/table")
const TableCell = imp("TableCell@@/components/ui/table")
const TableHead = imp("TableHead@@/components/ui/table")
const TableHeader = imp("TableHeader@@/components/ui/table")
const TableRow = imp("TableRow@@/components/ui/table")
const CrudListBodySkeleton = imp("CrudListBodySkeleton@@/components/routes/skeletons")
const DeleteModal = imp("DeleteModal=./delete-modal")
const ImportDialog = imp("ImportDialog=./import-dialog")
const fetchImportInfo = imp("fetchImportInfo@@/lib/import/client")
const ImportInfo = imp("t:ImportInfo@@/lib/import/client")
const CRUD_DELETE_ALL_SENTINEL = imp("CRUD_DELETE_ALL_SENTINEL@./delete-modal")
const FilterBar = imp("FilterBar@./filter-bar")
const ExportDialog = imp("ExportDialog=./export-dialog")
const AcarajeCalls_crud = imp("AcarajeCalls_crud=./[[api-calls]]")
const PresetBar = imp("PresetBar@@/components/presets/preset-bar")
const ColumnsMenu = imp("ColumnsMenu@@/components/presets/table-controls")
const PageSizeSelect = imp("PageSizeSelect@@/components/presets/table-controls")
const FieldMapping = imp("t:FieldMapping@@/lib/crud/field-mappings")
const readFileReferences = imp("readFileReferences@@/lib/crud/field-values")
const referenceName = imp("referenceName@@/lib/crud/field-values")

export const writeCrudListContent = () => code`
/** Same locale options as drive view (\`folder-contents-table\`). */
function formatDateLike(d: Date): string {
  return new Date(d).toLocaleString(undefined, {
    dateStyle: "short",
    timeStyle: "short",
  });
}

function tryFormatAsDate(val: unknown): string | null {
  if (val instanceof Date && !isNaN(val.getTime())) return formatDateLike(val);
  if (typeof val === "string") {
    const t = val.trim();
    if (!/^\\d{4}-\\d{2}-\\d{2}/.test(t)) return null;
    const parsed = new Date(t);
    if (!isNaN(parsed.getTime())) return formatDateLike(parsed);
  }
  return null;
}

/** A mapped field's cell: file names (the first and how many more) or a color swatch. Nothing is
 *  read from storage for the list; the record form previews the files. */
function MappedCell({ mapping, value }: { mapping: ${FieldMapping}; value: unknown }) {
  if (mapping.kind === "color") {
    if (typeof value !== "string" || !value) return <span className="text-muted-foreground">—</span>;
    return (
      <span className="flex items-center gap-1.5">
        <span className="h-3.5 w-3.5 shrink-0 rounded-sm border border-border" style={{ backgroundColor: value }} aria-hidden />
        <span className="font-mono">{value}</span>
      </span>
    );
  }
  const references = ${readFileReferences}(value, mapping.multiple);
  if (references.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span title={references.join("\\n")}>
      {${referenceName}(references[0])}
      {references.length > 1 && <span className="text-muted-foreground"> +{references.length - 1}</span>}
    </span>
  );
}

function formatCell(val: any): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "boolean") return val ? "true" : "false";
  const asDate = tryFormatAsDate(val);
  if (asDate !== null) return asDate;
  if (val instanceof Object && val.constructor === Object) return JSON.stringify(val);
  const str = String(val);
  if (str.length > 40) return str.slice(0, 40) + "…";
  return str;
}

/** Wraps a control in a hover/focus tooltip when there is something to explain. A disabled button
 *  gets no pointer events, so the trigger is a focusable span around it. */
function Explained({ reason, children }: { reason: string | null; children: React.ReactNode }) {
  if (!reason) return <>{children}</>;
  return (
    <${Tooltip}>
      <${TooltipTrigger} asChild>
        <span tabIndex={0} className="inline-flex">
          {children}
        </span>
      </${TooltipTrigger}>
      <${TooltipContent} className="whitespace-pre-line">{reason}</${TooltipContent}>
    </${Tooltip}>
  );
}

function copiesLabel(n: number): string {
  return n === 1 ? "1 copy" : n + " copies";
}

function serializeForClipboard(val: any): string {
  if (val === null || val === undefined) return "";
  if (val instanceof Date) return val.toISOString();
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

/** Only row selection is needed — sort/filter/pagination stay server-driven via URL params, so no
 *  row-model feature slots are registered. Kept at module scope: features must be stable. */
const tableFeatureSet = ${tableFeatures}({ ${rowSelectionFeature} });
const EMPTY_ROWS: Crud.RecordRow[] = [];

export default function CrudListContent() {
  const {
    handleDelete,
    data,
    columns,
    fieldMappings,
    deleteIds,
    selectedIds,
    deleteLoading,
    error,
    setSelectedIds,
    setDeleteIds,
    model,
    page,
    fetchData,
    filters,
    sortField,
    sortOrder,
    settings,
    presetId,
    presetSource,
    table: tableSettings,
    duplication,
    duplicating,
    setDuplicating,
    startDuplicate,
    confirmDuplicate,
    duplicateLoading,
    duplicateError,
    bulk,
  } = ${AcarajeCalls_crud}();

  const [exportOpen, setExportOpen] = ${useState}(false);
  // Bulk Update: the open panel, for the checked records or by its own copy of the filters.
  const [bulkMode, setBulkMode] = ${useState}<"selected" | "filter" | null>(null);
  const bulkBlocked = bulk === null ? "Loading the schema…" : bulk.available ? null : bulk.reason;

  // Data Import: whether this table takes imports (asked once per table), and the open dialog.
  const [importInfo, setImportInfo] = ${useState}<${ImportInfo} | null>(null);
  const [importUnavailable, setImportUnavailable] = ${useState}<string | null>(null);
  const [importOpen, setImportOpen] = ${useState}(false);
  ${useEffect}(() => {
    let cancelled = false;
    setImportInfo(null);
    setImportUnavailable(null);
    ${fetchImportInfo}(model).then((res) => {
      if (cancelled) return;
      if (!res.ok) setImportUnavailable(res.error);
      else if (!res.body.importable) setImportUnavailable(\`Records can't be imported into \${model}: \${res.body.reason}.\`);
      else setImportInfo(res.body);
    });
    return () => {
      cancelled = true;
    };
  }, [model]);

  const openDeleteModal = (idsToDelete: string[]) => {
    setDeleteIds(idsToDelete);
  };

  /** Confirms the duplication in progress; on success the row actions come back and the list
   *  refreshes with the same filters and sorting (its query is invalidated, not reset). */
  // One toast per duplication. The Edit before modal shows a failure next to the values being
  // fixed, so it gets no Error toast there; the inline confirmation has nowhere else to show it.
  // The server already keeps diagnostics out of these messages (DuplicationError or a generic one).
  const submitDuplicate = async (copies: number, values?: Record<string, unknown>) => {
    try {
      await ${notify}.track(confirmDuplicate(copies, values), {
        loading: \`Duplicating \${model} record…\`,
        success: (outcome) => \`Created \${copiesLabel(outcome.copies)} of \${model}\`,
        error: duplicating?.editing
          ? null
          : (err) => ({ title: "Couldn't duplicate the record", description: err instanceof Error && err.message ? err.message : "Try again." }),
      });
    } catch {
      // A changed or deleted source shows up in the refreshed list.
      fetchData();
    }
  };

  const goPage = (p: number) => tableSettings.goPage(p);
  const handleFiltersChange = (next: Crud.FilterGroup) => tableSettings.change({ filters: next }, 1);
  const handleSortChange = (field: string, order: Crud.SortOrder) => tableSettings.change({ sortField: field, sortOrder: order }, 1);

  const loading = data === null && !error;

  // Table presentation + selection only — sort/filter/pagination stay server-driven via URL params.
  const rowSelection = ${useMemo}<${RowSelectionState}>(() => {
    const map: ${RowSelectionState} = {};
    for (const id of selectedIds) map[id] = true;
    return map;
  }, [selectedIds]);

  const tableColumns = ${useMemo}<${ColumnDef}<typeof tableFeatureSet, Crud.RecordRow, any>[]>(() => {
    const selectColumn: ${ColumnDef}<typeof tableFeatureSet, Crud.RecordRow, any> = {
      id: "select",
      header: ({ table }) => (
        <${Checkbox}
          checked={table.getIsAllRowsSelected() ? true : table.getIsSomeRowsSelected() ? "indeterminate" : false}
          onCheckedChange={(checked) => table.toggleAllRowsSelected(checked === true)}
        />
      ),
      cell: ({ row }) => <${Checkbox} checked={row.getIsSelected()} onCheckedChange={(checked) => row.toggleSelected(checked === true)} />,
    };

    const dataColumns: ${ColumnDef}<typeof tableFeatureSet, Crud.RecordRow, any>[] = columns.map((col) => ({
      id: col.key,
      accessorFn: (row) => row[col.key],
      header: col.label,
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={${cn}("min-w-0 truncate whitespace-nowrap", col.key === "id" ? "text-muted-foreground/60" : "text-foreground")}>
            {fieldMappings[col.key] ? <MappedCell mapping={fieldMappings[col.key]} value={row.original[col.key]} /> : formatCell(row.original[col.key])}
          </span>
          <${Button}
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-6 w-6 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-foreground"
            aria-label="Copy to clipboard"
            title="Copy to clipboard"
            onClick={(e) => {
              e.stopPropagation();
              const text = serializeForClipboard(row.original[col.key]);
              void navigator.clipboard
                .writeText(text)
                .then(() => ${notify}.success("Copied"))
                .catch(() => ${notify}.error("Could not copy"));
            }}
          >
            <${Copy} className="w-3 h-3" />
          </${Button}>
        </div>
      ),
    }));

    const actionsColumn: ${ColumnDef}<typeof tableFeatureSet, Crud.RecordRow, any> = {
      id: "actions",
      header: () => <div className="text-right">Actions</div>,
      cell: ({ row }) => {
        if (duplicating && !duplicating.editing && duplicating.row.id === row.original.id && duplication?.plan) {
          const copies = ${parseCopies}(duplicating.copies);
          const blockers = copies.ok
            ? ${directDuplicationIssues}(duplication.plan, row.original, copies.value).map((issue) => issue.message)
            : [copies.error];
          const reason = blockers.length > 0 ? blockers.join("\\n") + (copies.ok ? "\\nUse Edit before to fix this." : "") : null;
          return (
            <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
              <span className="text-xs font-sans text-muted-foreground">Duplicate?</span>
              <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                Copies
                <${Input}
                  type="number"
                  min={${MIN_COPIES}}
                  max={${MAX_COPIES}}
                  step={1}
                  value={duplicating.copies}
                  onChange={(e) => setDuplicating({ ...duplicating, copies: e.target.value })}
                  className="h-7 w-16 px-2 text-xs font-mono"
                />
              </label>
              <Explained reason={reason}>
                <${Button}
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Confirm duplication"
                  disabled={reason !== null || duplicateLoading}
                  onClick={() => copies.ok && submitDuplicate(copies.value)}
                  className="h-7 w-7 text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10"
                >
                  {duplicateLoading ? <${Loader2} className="w-3.5 h-3.5 animate-spin" /> : <${Check} className="w-3.5 h-3.5" />}
                </${Button}>
              </Explained>
              <${Button}
                variant="ghost"
                size="icon-sm"
                aria-label="Cancel duplication"
                disabled={duplicateLoading}
                onClick={() => setDuplicating(null)}
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
              >
                <${X} className="w-3.5 h-3.5" />
              </${Button}>
              <${Button}
                variant="outline"
                size="sm"
                disabled={duplicateLoading}
                onClick={() => setDuplicating({ ...duplicating, editing: true })}
                className="h-7 px-2 text-xs"
              >
                Edit before
              </${Button}>
            </div>
          );
        }

        const duplicateBlocked = duplication === null ? "Loading the schema…" : duplication.unavailable;
        return (
        <div className="flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <Explained reason={duplicateBlocked}>
            <${Button}
              variant="ghost"
              size="icon-sm"
              aria-label="Duplicate"
              title={duplicateBlocked ? undefined : "Duplicate"}
              disabled={duplicateBlocked !== null || duplicating !== null}
              onClick={() => startDuplicate(row.original)}
              className="h-7 w-7 text-muted-foreground hover:text-primary hover:bg-primary/10"
            >
              <${CopyPlus} className="w-3.5 h-3.5" />
            </${Button}>
          </Explained>
          <${Link}
            href={${acarajePath}(\`/crud/\${model}/\${row.original.id}\`)}
            className="p-1.5 rounded hover:bg-primary/10 text-muted-foreground hover:text-primary transition-colors"
          >
            <${Pencil} className="w-3.5 h-3.5" />
          </${Link}>
          <${Button}
            variant="ghost"
            size="icon-sm"
            onClick={() => openDeleteModal([row.original.id])}
            className="h-7 w-7 text-muted-foreground hover:text-red-400 hover:bg-destructive/10"
          >
            <${Trash2} className="w-3.5 h-3.5" />
          </${Button}>
        </div>
        );
      },
    };

    return [selectColumn, ...dataColumns, actionsColumn];
  }, [columns, fieldMappings, model, duplication, duplicating, duplicateLoading]);

  const table = ${useTable}({
    features: tableFeatureSet,
    data: data?.records ?? EMPTY_ROWS,
    columns: tableColumns,
    state: { rowSelection },
    onRowSelectionChange: (updater) => {
      const next = typeof updater === "function" ? updater(rowSelection) : updater;
      setSelectedIds(new Set(Object.keys(next)));
    },
    getRowId: (row) => row.id,
  });

  return (
    <div className="p-8 space-y-6 animate-in">
      {exportOpen && (
        <${ExportDialog}
          model={model}
          list={{ filters, search: settings.search, sortField, sortOrder, columns: columns.map((column) => column.key) }}
          onClose={() => setExportOpen(false)}
        />
      )}

      {deleteIds.length > 0 && (
        <${DeleteModal}
          ids={deleteIds}
          deleteAllTotal={deleteIds.length === 1 && deleteIds[0] === ${CRUD_DELETE_ALL_SENTINEL} ? data?.total : undefined}
          onConfirm={handleDelete}
          onCancel={() => setDeleteIds([])}
          loading={deleteLoading}
        />
      )}
      {importOpen && importInfo && (
        <${ImportDialog} info={importInfo} onClose={() => setImportOpen(false)} onImported={fetchData} />
      )}

      {bulkMode && bulk && (
        <${BulkUpdatePanel}
          model={model}
          mode={bulkMode}
          selectedIds={Array.from(selectedIds)}
          filters={filters}
          config={bulk}
          // In the selection flow, processed records leave the selection and excluded ones stay.
          onUpdated={(result) => bulkMode === "selected" && setSelectedIds(${remainingSelection}(selectedIds, result))}
          onReload={fetchData}
          onClose={() => setBulkMode(null)}
        />
      )}

      {duplicating?.editing && duplication?.plan && (
        <${DuplicateModal}
          model={model}
          fields={duplication.fields}
          enums={duplication.enums}
          plan={duplication.plan}
          source={duplicating.row}
          copies={duplicating.copies}
          loading={duplicateLoading}
          error={duplicateError}
          onSubmit={(values, copies) => submitDuplicate(copies, values)}
          onCancel={() => setDuplicating(null)}
        />
      )}

      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground mb-1">
            <span>CRUD</span>
            <span>/</span>
            <span className="text-primary">{model}</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight">{model}</h1>
          {data && <p className="text-muted-foreground text-sm mt-1">{data.total.toLocaleString()} total records</p>}
        </div>
        {loading ? (
          <div className="flex gap-2">
            <${Skeleton} className="h-9 w-9" />
            <${Skeleton} className="h-9 w-28" />
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {selectedIds.size > 0 && (
              <Explained reason={bulkBlocked}>
                <${Button} variant="outline" disabled={bulkBlocked !== null} onClick={() => setBulkMode("selected")}>
                  <${PencilLine} className="w-3.5 h-3.5" />
                  Update {selectedIds.size} selected
                </${Button}>
              </Explained>
            )}
            {selectedIds.size > 0 && (
              <${Button} variant="destructive" onClick={() => openDeleteModal(Array.from(selectedIds))}>
                <${Trash2} className="w-3.5 h-3.5" />
                Delete {selectedIds.size} selected
              </${Button}>
            )}
            <${Button}
              variant="outline"
              disabled={!data?.total}
              onClick={() => setDeleteIds([${CRUD_DELETE_ALL_SENTINEL}])}
              className="border-destructive/35 text-red-400 hover:bg-destructive/10 hover:text-red-300"
            >
              <${Trash2} className="w-3.5 h-3.5" />
              Delete all
            </${Button}>
            <${Button} variant="outline" size="icon" onClick={fetchData}>
              <${RefreshCw} className="w-4 h-4" />
            </${Button}>
            <${Button} variant="outline" onClick={() => setExportOpen(true)}>
              <${Download} className="w-3.5 h-3.5" />
              Export
            </${Button}>
            <${Button}
              variant="outline"
              disabled={!importInfo}
              title={importUnavailable ?? undefined}
              onClick={() => setImportOpen(true)}
            >
              <${Upload} className="w-3.5 h-3.5" />
              Import
            </${Button}>
            <${Button} variant="outline" asChild>
              <${Link} href={${acarajePath}(\`/crud/\${model}/new\`)} className="flex items-center gap-2">
                <${Plus} className="w-4 h-4" />
                New {model}
              </${Link}>
            </${Button}>
          </div>
        )}
      </div>

      {loading ? (
        <${CrudListBodySkeleton} />
      ) : (
        <>
          {presetSource && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <${PresetBar}
                source={presetSource}
                settings={settings}
                presetId={presetId}
                onApply={(next, id) => {
                  // A preset shows other rows: nothing selected on the previous ones stays selected.
                  setSelectedIds(new Set());
                  tableSettings.apply(next, id);
                }}
                onAssociate={tableSettings.associate}
              />
              <div className="flex items-center gap-3">
                <${PageSizeSelect} value={settings.pageSize} onChange={(pageSize) => tableSettings.change({ pageSize }, 1)} />
                <${ColumnsMenu} source={presetSource} columns={settings.columns} onChange={(columns) => tableSettings.change({ columns })} />
              </div>
            </div>
          )}

          <div className="relative max-w-sm">
            <${Search} className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
            <${Input}
              value={tableSettings.searchInput}
              onChange={(e) => tableSettings.setSearchInput(e.target.value)}
              placeholder={\`Search \${model} records...\`}
              className="pl-9 font-mono"
            />
          </div>

          <div className="flex items-start gap-4">
            <div className="flex-1 min-w-0">
              <${FilterBar}
                model={model}
                filters={filters}
                sortField={sortField}
                sortOrder={sortOrder}
                onFiltersChange={handleFiltersChange}
                onSortChange={handleSortChange}
              />
            </div>
            <Explained reason={bulkBlocked}>
              <${Button} variant="outline" disabled={bulkBlocked !== null} onClick={() => setBulkMode("filter")}>
                <${PencilLine} className="w-3.5 h-3.5" />
                Update by filter
              </${Button}>
            </Explained>
          </div>

          {error && (
            <div className="flex items-center gap-3 px-4 py-3 rounded border border-destructive/30 bg-destructive/5 text-red-400 text-sm">
              <${AlertCircle} className="w-4 h-4 flex-shrink-0" />
              {error}
            </div>
          )}

          <${Card} className="overflow-hidden border-border/50">
            <div className="overflow-x-auto">
              <${Table}>
                <${TableHeader}>
                  {table.getHeaderGroups().map((headerGroup) => (
                    <${TableRow} key={headerGroup.id} className="border-b border-border/50 bg-secondary/20 hover:bg-secondary/20">
                      {headerGroup.headers.map((header) => (
                        <${TableHead}
                          key={header.id}
                          className={${cn}(
                            "h-auto px-4 py-3 text-xs font-mono font-medium text-muted-foreground uppercase tracking-wider",
                            header.id === "select" && "w-10",
                          )}
                        >
                          {header.isPlaceholder ? null : ${flexRender}(header.column.columnDef.header, header.getContext())}
                        </${TableHead}>
                      ))}
                    </${TableRow}>
                  ))}
                </${TableHeader}>
                <${TableBody}>
                  {data === null ? null : table.getRowModel().rows.length === 0 ? (
                    <${TableRow}>
                      <${TableCell} colSpan={columns.length + 2} className="px-4 py-12 text-center text-muted-foreground text-sm">
                        No records found
                      </${TableCell}>
                    </${TableRow}>
                  ) : (
                    table.getRowModel().rows.map((row) => (
                      <${TableRow}
                        key={row.id}
                        data-state={row.getIsSelected() ? "selected" : undefined}
                        className={${cn}(
                          "border-b border-border/20 hover:bg-accent/20 transition-colors group",
                          row.getIsSelected() && "bg-primary/15",
                        )}
                      >
                        {row.getAllCells().map((cell) => (
                          <${TableCell} key={cell.id} className="px-4 py-3 font-mono text-xs">
                            {${flexRender}(cell.column.columnDef.cell, cell.getContext())}
                          </${TableCell}>
                        ))}
                      </${TableRow}>
                    ))
                  )}
                </${TableBody}>
              </${Table}>
            </div>

            {data && data.pageCount > 1 && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-border/50 bg-secondary/10">
                <span className="text-xs font-mono text-muted-foreground">
                  Page {data.page} of {data.pageCount} · {data.total} records
                </span>
                <div className="flex items-center gap-1">
                  <${Button} variant="outline" size="icon-sm" onClick={() => goPage(page - 1)} disabled={page <= 1} className="h-7 w-7">
                    <${ChevronLeft} className="w-3.5 h-3.5" />
                  </${Button}>
                  {[...Array(Math.min(5, data.pageCount))].map((_, i) => {
                    const p = i + 1;
                    return (
                      <${Button}
                        key={p}
                        variant={p === page ? "default" : "ghost"}
                        size="icon-sm"
                        onClick={() => goPage(p)}
                        className={${cn}(
                          "h-7 w-7 text-xs font-mono",
                          p === page &&
                          "bg-primary/10 border border-primary/40 text-primary hover:bg-primary/20",
                        )}
                      >
                        {p}
                      </${Button}>
                    );
                  })}
                  <${Button}
                    variant="outline"
                    size="icon-sm"
                    onClick={() => goPage(page + 1)}
                    disabled={page >= data.pageCount}
                    className="h-7 w-7"
                  >
                    <${ChevronRight} className="w-3.5 h-3.5" />
                  </${Button}>
                </div>
              </div>
            )}
          </${Card}>
        </>
      )}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeCrudListContent;
