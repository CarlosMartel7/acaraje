import { code, imp } from "ts-poet";

const Table2 = imp("Table2@lucide-react")
const Database = imp("Database@lucide-react")
const cn = imp("cn@@/lib/utils")
const ProvenanceBadge = imp("ProvenanceBadge@./metadata")

export const writeSchemaModelsTab = () => code`
type SchemaMatch = { name: string; matchedColumns: string[] };

const itemClass = (isSelected: boolean) =>
  ${cn}(
    "flex w-full items-center gap-2.5 rounded-lg px-3.5 py-[11px] text-left text-[13px] transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
    isSelected
      ? "bg-accent text-foreground shadow-[inset_3px_0_0_hsl(var(--primary))]"
      : "text-foreground/80 hover:bg-accent/60 hover:text-foreground",
  );

function MatchedColumns({ match }: { match: SchemaMatch | undefined }) {
  if (!match?.matchedColumns.length) return null;
  return <span className="block truncate pl-[26px] font-mono text-[10px] text-muted-foreground">matches {match.matchedColumns.join(", ")}</span>;
}

export function SchemaModelsTab({
  models,
  matches,
  databaseOnlyTables,
  selectedModelName,
  selectedTable,
  onSelectModel,
  onSelectTable,
}: {
  models: Schema.Model[];
  matches: Map<string, SchemaMatch>;
  databaseOnlyTables: { table: SchemaMetadata.TableMetadata; match: SchemaMatch }[];
  selectedModelName: string | null;
  /** The selected database-only table, matched by schema and name. */
  selectedTable: SchemaMetadata.TableMetadata | null;
  onSelectModel: (modelName: string) => void;
  onSelectTable: (table: SchemaMetadata.TableMetadata) => void;
}) {
  if (models.length === 0 && databaseOnlyTables.length === 0) {
    return <p className="px-3.5 py-6 text-center text-xs text-muted-foreground">No models or columns match your filter</p>;
  }

  return (
    <div className="space-y-3">
      <ul className="flex flex-col gap-1">
        {models.map((model) => {
          const isSelected = selectedModelName === model.name;
          return (
            <li key={model.name}>
              <button type="button" onClick={() => onSelectModel(model.name)} aria-current={isSelected ? "true" : undefined} className={itemClass(isSelected)}>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2.5">
                    <${Table2} className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate">{model.name}</span>
                    {model.mapName && <span className="truncate font-mono text-[10px] text-muted-foreground">@{model.mapName}</span>}
                    <span className="ml-auto flex-shrink-0 text-[11px] text-muted-foreground">{model.fields.length} fields</span>
                  </span>
                  <MatchedColumns match={matches.get(model.name)} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {databaseOnlyTables.length > 0 && (
        <div>
          <p className="px-3.5 pb-1 text-[11px] font-semibold text-muted-foreground">In the database only</p>
          <ul className="flex flex-col gap-1">
            {databaseOnlyTables.map(({ table, match }) => {
              const isSelected = selectedTable !== null && selectedTable.name === table.name && selectedTable.schema === table.schema;
              return (
                <li key={(table.schema ?? "") + "." + table.name}>
                  <button type="button" onClick={() => onSelectTable(table)} aria-current={isSelected ? "true" : undefined} className={itemClass(isSelected)}>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2.5">
                        <${Database} className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                        <span className="min-w-0 truncate font-mono text-xs">
                          {table.schema !== null && databaseOnlyTables.filter((other) => other.table.name === table.name).length > 1 && table.schema + "."}
                          {table.name}
                        </span>
                        <span className="ml-auto"><${ProvenanceBadge} status={table.status} /></span>
                      </span>
                      <MatchedColumns match={match} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeSchemaModelsTab;
