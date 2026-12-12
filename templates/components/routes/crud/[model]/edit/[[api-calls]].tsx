import { code, imp } from "ts-poet";

const useMemo = imp("useMemo@react")
const useParams = imp("useParams@next/navigation")
const useRouter = imp("useRouter@next/navigation")
const useSchemas = imp("useSchemas@@/query/hooks/use-schemas")
const useCrudRecord = imp("useCrudRecord@@/query/hooks/use-crud")
const useCrudUpdate = imp("useCrudUpdate@@/query/hooks/use-crud")
const useInvalidateRecordHistory = imp("useInvalidateRecordHistory@@/query/hooks/use-audit")
const notify = imp("notify@@/lib/notify")
const fieldIssuesOf = imp("fieldIssuesOf@@/lib/crud/field-values")

export const writeCrudEditApiCalls = () => code`
export default function AcarajeCalls_crud_edit() {
  const params = ${useParams}();
  const router = ${useRouter}();
  const model = params.model as string;
  const id = params.id as string;

  const { data: schemaData } = ${useSchemas}();
  const { data: record, isError: recordIsError, error: recordError } = ${useCrudRecord}(model, id);
  const updateMutation = ${useCrudUpdate}(model, id);
  const invalidateHistory = ${useInvalidateRecordHistory}();

  const modelDef = ${useMemo}(
    () => schemaData?.models?.find((m) => m.name.toLowerCase() === model.toLowerCase()) ?? null,
    [schemaData, model],
  );

  // The error's details stay above the form, where the user fixes them.
  // A saved change is a new audit event: the History tab reads the record's history again.
  const handleSubmit = async (data: Record<string, any>) => {
    await ${notify}.track(updateMutation.mutateAsync(data), {
      loading: "Saving changes…",
      success: "Changes saved",
      error: { title: \`Couldn't save the \${model} record\`, description: "See the details above the form." },
    });
    void invalidateHistory(model, id);
  };

  return {
    model,
    id,
    router,
    schemaData: schemaData ?? null,
    record: record ?? (recordIsError ? { error: recordError?.message ?? "Record not found" } : null),
    modelDef,
    saving: updateMutation.isPending,
    error: updateMutation.error ? updateMutation.error.message : null,
    // A save refused for mapped fields (file references, colors): shown at each field.
    fieldIssues: ${fieldIssuesOf}(updateMutation.error),
    handleSubmit,
  };
}
`.toString({ prefix: '"use client";' });

export default writeCrudEditApiCalls;
