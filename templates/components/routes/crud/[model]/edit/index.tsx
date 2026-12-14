import { code, imp } from "ts-poet";

const Link = imp("Link=next/link")
const acarajePath = imp("acarajePath@@/lib/acaraje-routes")
const ChevronLeft = imp("ChevronLeft@lucide-react")
const AlertCircle = imp("AlertCircle@lucide-react")
const Card = imp("Card@@/components/ui/card")
const DynamicForm = imp("DynamicForm@@/components/routes/crud/dynamic-form")
const CrudFormBodySkeleton = imp("CrudFormBodySkeleton@@/components/routes/skeletons")
const Tabs = imp("Tabs@@/components/ui/tabs")
const TabsList = imp("TabsList@@/components/ui/tabs")
const TabsTrigger = imp("TabsTrigger@@/components/ui/tabs")
const TabsContent = imp("TabsContent@@/components/ui/tabs")
const RecordHistory = imp("RecordHistory@./record-history")
const AcarajeCalls_crud_edit = imp("AcarajeCalls_crud_edit=./[[api-calls]]")

export const writeCrudEditContent = () => code`
export function CrudEditContent() {
  const { model, id, router, schemaData, record, modelDef, saving, error, fieldIssues, handleSubmit, formRevision, reloadForm } =
    ${AcarajeCalls_crud_edit}();

  return (
    <div className="p-8 space-y-6 animate-in max-w-4xl">
      <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground">
        <${Link} href={${acarajePath}(\`/crud/\${model}\`)} className="flex items-center gap-1 hover:text-primary transition-colors">
          <${ChevronLeft} className="w-3.5 h-3.5" />
          {model}
        </${Link}>
        <span>/</span>
        <span className="text-muted-foreground/60 truncate max-w-xs">{id}</span>
      </div>

      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Edit <span className="text-primary">{model}</span>
        </h1>
        <p className="text-muted-foreground text-sm font-mono mt-1 truncate">{id}</p>
      </div>

      {error && (
        <div className="flex items-center gap-3 px-4 py-3 rounded border border-destructive/30 bg-destructive/5 text-red-400 text-sm">
          <${AlertCircle} className="w-4 h-4 flex-shrink-0" />
          <span className="font-mono text-xs">{error}</span>
        </div>
      )}

      {record === null ? (
        <${CrudFormBodySkeleton} />
      ) : record?.error ? (
        <div className="text-center py-12 text-muted-foreground">Record not found</div>
      ) : modelDef ? (
        // Details stays mounted while History is open, so unsaved edits survive switching tabs;
        // History mounts only while open, so it loads on demand and again on every reopen.
        <${Tabs} defaultValue="details">
          <${TabsList} aria-label="Record views">
            <${TabsTrigger} value="details">Details</${TabsTrigger}>
            <${TabsTrigger} value="history">History</${TabsTrigger}>
          </${TabsList}>
          <${TabsContent} value="details" forceMount className="data-[state=inactive]:hidden">
            <${Card} className="p-6">
              <${DynamicForm}
                key={formRevision}
                modelName={modelDef.name}
                fields={modelDef.fields}
                enums={schemaData?.enums ?? []}
                initialData={record}
                fieldIssues={fieldIssues}
                onSubmit={handleSubmit}
                onCancel={() => router.push(${acarajePath}(\`/crud/\${model}\`))}
                isLoading={saving}
              />
            </${Card}>
          </${TabsContent}>
          <${TabsContent} value="history">
            <${RecordHistory}
              model={model}
              id={id}
              fieldTypes={Object.fromEntries(modelDef.fields.map((field) => [field.name, field.type]))}
              onReverted={reloadForm}
            />
          </${TabsContent}>
        </${Tabs}>
      ) : null}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeCrudEditContent;
