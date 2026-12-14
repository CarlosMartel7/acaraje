import { code, imp } from "ts-poet";

const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const useParams = imp("useParams@next/navigation")
const useRouter = imp("useRouter@next/navigation")
const acarajePath = imp("acarajePath@@/lib/acaraje-routes")
const useSchemas = imp("useSchemas@@/query/hooks/use-schemas")
const useCrudCreateWithUndo = imp("useCrudCreateWithUndo@@/query/hooks/use-crud")
const useOfferUndo = imp("useOfferUndo@@/components/routes/crud/[model]/undo-toast")
const notify = imp("notify@@/lib/notify")
const fieldIssuesOf = imp("fieldIssuesOf@@/lib/crud/field-values")

export const writeCrudNewApiCalls = () => code`
export default function AcarajeCalls_crud_new() {
  const params = ${useParams}();
  const router = ${useRouter}();
  const model = params.model as string;

  const { data: schemaData } = ${useSchemas}();
  const createMutation = ${useCrudCreateWithUndo}(model);
  const offerUndo = ${useOfferUndo}(model);
  const [stayOnPage, setStayOnPage] = ${useState}(false);
  const [formVersion, setFormVersion] = ${useState}(0);

  const modelDef = ${useMemo}(
    () => schemaData?.models?.find((m) => m.name.toLowerCase() === model.toLowerCase()) ?? null,
    [schemaData, model],
  );

  // The toast reports the outcome and survives the redirect to the list, offering Undo when the
  // creation can be undone; the error's details stay above the form, where the user fixes them.
  const handleSubmit = async (data: Record<string, any>) => {
    try {
      await ${notify}.track(createMutation.mutateAsync(data), {
        loading: \`Creating \${model} record…\`,
        success: ({ undo }) => ({ title: \`\${model} record created\`, action: offerUndo(undo) }),
        error: { title: \`Couldn't create the \${model} record\`, description: "See the details above the form." },
      });
      if (stayOnPage) setFormVersion((version) => version + 1);
      else router.push(${acarajePath}(\`/crud/\${model}\`));
    } catch {
      // surfaced via createMutation.error below
    }
  };

  return {
    model,
    router,
    schemaData: schemaData ?? null,
    modelDef,
    stayOnPage,
    setStayOnPage,
    formVersion,
    loading: createMutation.isPending,
    error: createMutation.error ? (createMutation.error as Error).message : null,
    // A save refused for mapped fields (file references, colors): shown at each field.
    fieldIssues: ${fieldIssuesOf}(createMutation.error),
    handleSubmit,
  };
}
`.toString({ prefix: '"use client";' });

export default writeCrudNewApiCalls;
