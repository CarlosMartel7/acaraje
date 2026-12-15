import { code, imp } from "ts-poet";

const useRouter = imp("useRouter@next/navigation")
const useEffect = imp("useEffect@react")
const acarajePath = imp("acarajePath@@/lib/acaraje-routes")
const useSchemas = imp("useSchemas@@/query/hooks/use-schemas")
const useStats = imp("useStats@@/query/hooks/use-stats")

export const writeSchemasApiCalls = () => code`
interface AcarajeCalls_schemasProps {
  search: string;
  setActiveTab: (activeTab: "models" | "enums") => void;
  tabParam: string;
  selectedModelName: string;
  /** A table only the database has, selected instead of a model. */
  selectedTableName: string;
  /** Its schema ("" when the link names none): same-named tables in different schemas are different tables. */
  selectedTableSchema: string;
  router: ReturnType<typeof ${useRouter}>;
}

/** A model or database-only table the search found, with the columns that matched (none when its name did). */
export type SchemaMatch = { name: string; matchedColumns: string[] };

const columnNames = (table: SchemaMetadata.TableMetadata | undefined) =>
  (table?.columns ?? []).map((column) => (column.declared ?? column.verified)!.name);

function matchesOf(name: string, otherNames: string[], q: string): SchemaMatch | null {
  if (!q || name.toLowerCase().includes(q)) return { name, matchedColumns: [] };
  const matchedColumns = [...new Set(otherNames.filter((column) => column.toLowerCase().includes(q)))];
  return matchedColumns.length ? { name, matchedColumns } : null;
}

export default function AcarajeCalls_schemas({ search, setActiveTab, tabParam, selectedModelName, selectedTableName, selectedTableSchema, router }: AcarajeCalls_schemasProps) {
  const { data } = ${useSchemas}();
  const { data: stats } = ${useStats}();

  ${useEffect}(() => {
    if (tabParam === "enums" || tabParam === "enum") setActiveTab("enums");
    else if (tabParam === "models") setActiveTab("models");
  }, [tabParam]);

  const q = search.trim().toLowerCase();
  const tables = data?.metadata.tables ?? [];
  const tableOf = (model: string) => tables.find((table) => table.model === model);

  // Models match on their name, table name, fields or columns; tables only the database has, on their name or columns.
  const modelMatches = new Map<string, SchemaMatch>();
  for (const model of data?.models ?? []) {
    const table = tableOf(model.name);
    const names = [...model.fields.map((field) => field.name), ...columnNames(table), ...(model.mapName ? [model.mapName] : [])];
    const match = matchesOf(model.name, names, q);
    if (match) modelMatches.set(model.name, match);
  }
  const filteredModels = (data?.models ?? []).filter((m) => modelMatches.has(m.name));
  const databaseOnlyTables = tables.filter((table) => table.model === null);
  const filteredTables = databaseOnlyTables
    .map((table) => ({ table, match: matchesOf(table.name, columnNames(table), q) }))
    .filter((entry): entry is { table: SchemaMetadata.TableMetadata; match: SchemaMatch } => entry.match !== null);

  const filteredEnums = data?.enums.filter((e) => e.name.toLowerCase().includes(search.toLowerCase())) || [];

  const selectedTable = selectedTableName
    ? databaseOnlyTables.find((table) => table.name === selectedTableName && (selectedTableSchema === "" || table.schema === selectedTableSchema)) ?? null
    : null;
  // Fall back to the first model so the viewer is never empty when the URL names no (or an unknown) model.
  const selectedModel = selectedTable ? null : data?.models.find((m) => m.name === selectedModelName) ?? data?.models[0] ?? null;
  const selectedModelTable = selectedModel ? tableOf(selectedModel.name) ?? null : null;

  const recordCounts: Record<string, number | null> = Object.fromEntries(
    (stats?.modelsOverview ?? []).map((m) => [m.name, m.recordCount]),
  );

  const handleSelectModel = (modelName: string) => {
    const params = new URLSearchParams();
    params.set("tab", "models");
    params.set("model", modelName);
    router.push(\`\${${acarajePath}("/schemas")}?\${params.toString()}\`);
  };

  const handleSelectTable = (table: SchemaMetadata.TableMetadata) => {
    const params = new URLSearchParams();
    params.set("tab", "models");
    params.set("table", table.name);
    if (table.schema !== null) params.set("schema", table.schema);
    router.push(\`\${${acarajePath}("/schemas")}?\${params.toString()}\`);
  };

  return {
    data: data ?? null,
    filteredModels,
    modelMatches,
    filteredTables,
    filteredEnums,
    selectedModel,
    selectedModelTable,
    selectedTable,
    recordCounts,
    handleSelectModel,
    handleSelectTable,
    router,
  };
}
`.toString({ prefix: '"use client";' });

export default writeSchemasApiCalls;
