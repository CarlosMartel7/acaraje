import { code, imp } from "ts-poet";

const useRouter = imp("useRouter@next/navigation")
const acarajePath = imp("acarajePath@@/lib/acaraje-routes")
const useRoutines = imp("useRoutines@@/query/hooks/use-routines")
const useRoutine = imp("useRoutine@@/query/hooks/use-routines")

export const writeRoutinesApiCalls = () => code`
export type RoutineKindFilter = "all" | SchemaMetadata.Routine["kind"];

interface AcarajeCalls_routinesProps {
  search: string;
  schema: string;
  kind: RoutineKindFilter;
  selectedId: string | null;
  router: ReturnType<typeof ${useRouter}>;
}

export default function AcarajeCalls_routines({ search, schema, kind, selectedId, router }: AcarajeCalls_routinesProps) {
  const { data, isLoading, error } = ${useRoutines}();
  const listed = data?.status === "verified" ? data.routines ?? [] : [];

  const q = search.trim().toLowerCase();
  const filtered = listed.filter(
    (routine) =>
      (schema === "all" || (routine.schema ?? "") === schema) &&
      (kind === "all" || routine.kind === kind) &&
      (!q || routine.name.toLowerCase().includes(q) || routine.signature.toLowerCase().includes(q)),
  );
  const schemas = [...new Set(listed.map((routine) => routine.schema ?? ""))].sort();
  const kinds = [...new Set(listed.map((routine) => routine.kind))];

  // The detail (with its definition) is fetched only for the selected routine.
  const selected = selectedId ?? filtered[0]?.id ?? null;
  const detail = ${useRoutine}(selected);

  const handleSelect = (id: string) => {
    const params = new URLSearchParams();
    params.set("routine", id);
    router.push(\`\${${acarajePath}("/routines")}?\${params.toString()}\`);
  };

  return { data: data ?? null, isLoading, error, filtered, schemas, kinds, selected, detail, handleSelect };
}
`.toString({ prefix: '"use client";' });

export default writeRoutinesApiCalls;
