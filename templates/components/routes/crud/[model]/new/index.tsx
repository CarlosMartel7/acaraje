import { code, imp } from "ts-poet";

const Link = imp("Link=next/link")
const acarajePath = imp("acarajePath@@/lib/acaraje-routes")
const ChevronLeft = imp("ChevronLeft@lucide-react")
const AlertCircle = imp("AlertCircle@lucide-react")
const Card = imp("Card@@/components/ui/card")
const DynamicForm = imp("DynamicForm@@/components/routes/crud/dynamic-form")
const CrudFormBodySkeleton = imp("CrudFormBodySkeleton@@/components/routes/skeletons")
const AcarajeCalls_crud_new = imp("AcarajeCalls_crud_new=./[[api-calls]]")

export const writeCrudNewContent = () => code`
export function CrudNewContent() {
  const { model, router, schemaData, modelDef, loading, error, fieldIssues, handleSubmit } = ${AcarajeCalls_crud_new}();

  return (
    <div className="p-8 space-y-6 animate-in max-w-4xl">
      <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground">
        <${Link} href={${acarajePath}(\`/crud/\${model}\`)} className="flex items-center gap-1 hover:text-primary transition-colors">
          <${ChevronLeft} className="w-3.5 h-3.5" />
          {model}
        </${Link}>
        <span>/</span>
        <span className="text-primary">new</span>
      </div>

      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          New <span className="text-primary">{model}</span>
        </h1>
        <p className="text-muted-foreground text-sm mt-1">Fill in the fields below to create a new record</p>
      </div>

      {error && (
        <div className="flex items-center gap-3 px-4 py-3 rounded border border-destructive/30 bg-destructive/5 text-red-400 text-sm">
          <${AlertCircle} className="w-4 h-4 flex-shrink-0" />
          <span className="font-mono text-xs">{error}</span>
        </div>
      )}

      {modelDef ? (
        <${Card} className="p-6">
          <${DynamicForm}
            modelName={modelDef.name}
            fields={modelDef.fields}
            enums={schemaData?.enums ?? []}
            fieldIssues={fieldIssues}
            onSubmit={handleSubmit}
            onCancel={() => router.push(${acarajePath}(\`/crud/\${model}\`))}
            isLoading={loading}
          />
        </${Card}>
      ) : (
        <${CrudFormBodySkeleton} />
      )}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeCrudNewContent;
