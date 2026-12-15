import { code, imp } from "ts-poet";

const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const useParams = imp("useParams@next/navigation")
const useRouter = imp("useRouter@next/navigation")
const useSchemas = imp("useSchemas@@/query/hooks/use-schemas")
const useCrudRecord = imp("useCrudRecord@@/query/hooks/use-crud")
const useCrudUpdateWithUndo = imp("useCrudUpdateWithUndo@@/query/hooks/use-crud")
const useOfferUndo = imp("useOfferUndo@@/components/routes/crud/[model]/undo-toast")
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
  const updateMutation = ${useCrudUpdateWithUndo}(model, id);
  const offerUndo = ${useOfferUndo}(model);
  // Bumped when a reversal (Undo, History's Revert) changes the record under the form: the form
  // starts again from the record as stored, which a form already edited wouldn't pick up.
  const [formRevision, setFormRevision] = ${useState}(0);
  const reloadForm = () => setFormRevision((revision) => revision + 1);
  const invalidateHistory = ${useInvalidateRecordHistory}();

  const modelDef = ${useMemo}(
    () => schemaData?.models?.find((m) => m.name.toLowerCase() === model.toLowerCase()) ?? null,
    [schemaData, model],
  );

  // The error's details stay above the form, where the user fixes them. The toast offers Undo
  // when the edit can be undone. A saved change is a new audit event: the History tab reads the
  // record's history again.
  const handleSubmit = async (data: Record<string, any>) => {
    await ${notify}.track(updateMutation.mutateAsync(data), {
      loading: "Saving changes…",
      success: ({ undo }) => ({ title: "Changes saved", action: offerUndo(undo, reloadForm) }),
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
    formRevision,
    reloadForm,
  };
}
`.toString({ prefix: '"use client";' });

export default writeCrudEditApiCalls;
