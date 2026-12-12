import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react")
const useMemo = imp("useMemo@react")
const useState = imp("useState@react")
const createPortal = imp("createPortal@react-dom")
const AlertCircle = imp("AlertCircle@lucide-react")
const CopyPlus = imp("CopyPlus@lucide-react")
const Card = imp("Card@@/components/ui/card")
const Input = imp("Input@@/components/ui/input")
const DynamicForm = imp("DynamicForm@@/components/routes/crud/dynamic-form")
const FormIssue = imp("t:FormIssue@@/components/routes/crud/dynamic-form")
const DuplicationPlan = imp("t:DuplicationPlan@@/lib/crud/duplication")
const MAX_COPIES = imp("MAX_COPIES@@/lib/crud/duplication")
const MIN_COPIES = imp("MIN_COPIES@@/lib/crud/duplication")
const buildDuplicatePrefill = imp("buildDuplicatePrefill@@/lib/crud/duplication")
const duplicationIssues = imp("duplicationIssues@@/lib/crud/duplication")
const parseCopies = imp("parseCopies@@/lib/crud/duplication")
const withExplicitBlanks = imp("withExplicitBlanks@@/lib/crud/duplication")
const formKey = imp("formKey@@/lib/crud/build-form-schema")

// "Edit before": the model's create form, prefilled from the source with the shared duplication
// rules, whose submitted values apply to every copy of the batch.
export const writeDuplicateModal = () => code`
export default function DuplicateModal({
  model,
  fields,
  enums,
  plan,
  source,
  copies: initialCopies,
  loading,
  error,
  onSubmit,
  onCancel,
}: {
  model: string;
  fields: Schema.Field[];
  enums: Schema.EnumType[];
  plan: ${DuplicationPlan};
  source: Crud.RecordRow;
  /** The quantity chosen in the row, carried into the modal. */
  copies: string;
  loading: boolean;
  error: string | null;
  onSubmit: (values: Record<string, unknown>, copies: number) => Promise<void>;
  onCancel: () => void;
}) {
  const [mounted, setMounted] = ${useState}(false);
  ${useEffect}(() => setMounted(true), []);
  const [copiesInput, setCopiesInput] = ${useState}(initialCopies);
  const copies = ${parseCopies}(copiesInput);

  const prefill = ${useMemo}(() => ${buildDuplicatePrefill}(plan, source), [plan, source]);
  // Generated keys, timestamps and audit fields are created fresh for every copy, so the form
  // doesn't offer them (the server ignores them too).
  const formFields = ${useMemo}(() => {
    const locked = new Set(plan.columns.filter((column) => !column.editable).map((column) => column.key));
    return fields.filter((field) => !locked.has(${formKey}(field)));
  }, [fields, plan]);

  // Required fields are the form's own validation; this adds the batch rules: a composite unique
  // constraint repeating the source, and unique values several copies would share.
  const validateValues = (values: Record<string, unknown>): ${FormIssue}[] => {
    if (!copies.ok) return [{ message: copies.error, columns: [] }];
    return ${duplicationIssues}(plan, ${withExplicitBlanks}(plan, values, source), copies.value, source).filter(
      (issue) => issue.kind !== "missing",
    );
  };

  const count = copies.ok ? copies.value : 0;
  const overlay = (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-sm">
      <${Card} className="w-full max-w-3xl mx-4 max-h-[90vh] overflow-y-auto p-6 shadow-2xl bg-background space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-primary/10 border border-primary/30 flex items-center justify-center">
            <${CopyPlus} className="w-4 h-4 text-primary" />
          </div>
          <div>
            <p className="font-semibold text-sm">
              Duplicate <span className="text-primary">{model}</span>
            </p>
            <p className="text-xs text-muted-foreground">These values apply to every copy. The original record stays as it is.</p>
          </div>
        </div>

        {error && (
          <div className="flex items-center gap-3 px-4 py-3 rounded border border-destructive/30 bg-destructive/5 text-red-400 text-sm">
            <${AlertCircle} className="w-4 h-4 flex-shrink-0" />
            <span className="font-mono text-xs">{error}</span>
          </div>
        )}

        <${DynamicForm}
          modelName={model}
          fields={formFields}
          enums={enums}
          initialData={prefill}
          isLoading={loading}
          submitLabel={count === 1 ? "Create 1 copy" : count > 1 ? \`Create \${count} copies\` : "Create copies"}
          validateValues={validateValues}
          // Copies are written by the duplicate handlers, which don't check mapped file references:
          // their values are prefilled and edited with the standard controls.
          useFieldMappings={false}
          onSubmit={async (values) => {
            // A blank ordinary field means empty in a copy, not the column's default.
            if (copies.ok) await onSubmit(${withExplicitBlanks}(plan, values, source), copies.value);
          }}
          onCancel={onCancel}
          extra={
            <div className="flex items-center gap-3 pt-2">
              <label htmlFor="duplicate-copies" className="text-xs font-mono text-muted-foreground">
                Copies
              </label>
              <${Input}
                id="duplicate-copies"
                type="number"
                min={${MIN_COPIES}}
                max={${MAX_COPIES}}
                step={1}
                value={copiesInput}
                onChange={(e) => setCopiesInput(e.target.value)}
                className="h-8 w-24 font-mono"
              />
            </div>
          }
        />
      </${Card}>
    </div>
  );

  if (!mounted) return null;
  return ${createPortal}(overlay, document.body);
}
`.toString({ prefix: '"use client";' });

export default writeDuplicateModal;
