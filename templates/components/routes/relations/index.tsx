import { code, imp } from "ts-poet";

const useState = imp("useState@react")
const GitBranch = imp("GitBranch@lucide-react")
const Search = imp("Search@lucide-react")
const Input = imp("Input@@/components/ui/input")
const Tabs = imp("Tabs@@/components/ui/tabs")
const TabsContent = imp("TabsContent@@/components/ui/tabs")
const TabsList = imp("TabsList@@/components/ui/tabs")
const TabsTrigger = imp("TabsTrigger@@/components/ui/tabs")
const RelationModelCard = imp("RelationModelCard@./relation-model-card")
const RELATION_LABELS = imp("RELATION_LABELS@./relations-constants")
const RELATION_TYPES = imp("RELATION_TYPES@./relations-constants")
const KEY_FILTERS = imp("KEY_FILTERS@./relations-constants")
const Card = imp("Card@@/components/ui/card")
const Select = imp("Select@@/components/ui/select")
const SelectContent = imp("SelectContent@@/components/ui/select")
const SelectItem = imp("SelectItem@@/components/ui/select")
const SelectTrigger = imp("SelectTrigger@@/components/ui/select")
const SelectValue = imp("SelectValue@@/components/ui/select")
const ProvenanceBadge = imp("ProvenanceBadge@@/components/routes/schemas/metadata")
const VerificationNote = imp("VerificationNote@@/components/routes/schemas/metadata")
const RelationsHeader = imp("RelationsHeader@@/components/routes/skeletons")
const RelationsBodySkeleton = imp("RelationsBodySkeleton@@/components/routes/skeletons")
const AcarajeCalls_relations = imp("AcarajeCalls_relations=./[[api-calls]]")

export const writeRelationsContent = () => code`
type RelationFilter = "all" | Relations.Relation["type"];
type KeyFilter = (typeof ${KEY_FILTERS})[number]["value"];

function groupByModel(rels: Relations.RelationMetadata[]) {
  return rels.reduce<Record<string, Relations.RelationMetadata[]>>((acc, r) => {
    (acc[r.from] ??= []).push(r);
    return acc;
  }, {});
}

export function RelationsContent() {
  const { allRelations, databaseOnly, verification, loading } = ${AcarajeCalls_relations}();
  const [filter, setFilter] = ${useState}<RelationFilter>("all");
  const [keyFilter, setKeyFilter] = ${useState}<KeyFilter>("all");
  const [search, setSearch] = ${useState}("");
  const [hoveredModel, setHoveredModel] = ${useState}<string | null>(null);

  const [selectedModel, setSelectedModel] = ${useState}<string | null>(null);

  function selectModel(model: string | null) {
    setHoveredModel(null);
    setSelectedModel(model === selectedModel ? null : model);
  }

  const getFiltered = (f: RelationFilter) =>
    allRelations.filter((r) => {
      if (f !== "all" && r.type !== f) return false;
      if (keyFilter !== "all" && r.foreignKey?.status !== keyFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        return (
          r.from.toLowerCase().includes(q) ||
          r.to.toLowerCase().includes(q) ||
          r.fromField.toLowerCase().includes(q) ||
          r.columnPairs.some((pair) => pair.from.toLowerCase().includes(q) || pair.to.toLowerCase().includes(q))
        );
      }
      return true;
    });

  const activeModel = selectedModel ?? hoveredModel;
  const connectedModels = activeModel
    ? new Set(allRelations.filter((r) => r.from === activeModel || r.to === activeModel).flatMap((r) => [r.from, r.to]))
    : null;

  const typeCount = Object.fromEntries(
    ${RELATION_TYPES}.map((type) => [type, allRelations.filter((r) => r.type === type).length]),
  ) as Record<Relations.Relation["type"], number>;

  const modelCount = new Set(allRelations.map((r) => r.from)).size;
  const summary = loading
    ? undefined
    : \`\${allRelations.length} relation\${allRelations.length !== 1 ? "s" : ""} across \${modelCount} model\${modelCount !== 1 ? "s" : ""}\`;

  return (
    <div className="space-y-5 p-6 animate-in">
      <${RelationsHeader} summary={summary} />

      {loading ? (
        <${RelationsBodySkeleton} />
      ) : (
        <${Tabs} value={filter} onValueChange={(v) => { selectModel(null); setFilter(v as RelationFilter); }}>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-[280px]">
              <${Search} className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <${Input}
                value={search}
                onChange={(e) => { selectModel(null); setSearch(e.target.value); }}
                placeholder="Filter models, fields and columns…"
                aria-label="Filter relations"
                className="h-[38px] pl-9 text-xs"
              />
            </div>
            <${Select} value={keyFilter} onValueChange={(v) => { selectModel(null); setKeyFilter(v as KeyFilter); }}>
              <${SelectTrigger} className="h-[38px] w-[210px] text-xs" aria-label="Foreign key">
                <${SelectValue} />
              </${SelectTrigger}>
              <${SelectContent}>
                {${KEY_FILTERS}.map((option) => (
                  <${SelectItem} key={option.value} value={option.value}>
                    {option.label}
                  </${SelectItem}>
                ))}
              </${SelectContent}>
            </${Select}>
            <${TabsList} aria-label="Relation type">
              <${TabsTrigger} value="all">All {allRelations.length}</${TabsTrigger}>
              {${RELATION_TYPES}.map((type) => (
                <${TabsTrigger} key={type} value={type} title={type.replace(/-/g, " ")} disabled={typeCount[type] === 0}>
                  {${RELATION_LABELS}[type]}
                  <span className="ml-1.5 opacity-60">{typeCount[type]}</span>
                </${TabsTrigger}>
              ))}
            </${TabsList}>
          </div>
          {verification && <${VerificationNote} verification={verification} className="mt-2.5" />}

          {(["all", ...${RELATION_TYPES}] as const).map((tabValue) => {
            const cards = Object.entries(groupByModel(getFiltered(tabValue)));
            if (selectedModel) {
              const rank = (model: string) => model === selectedModel ? 0 : connectedModels?.has(model) ? 1 : 2;
              cards.sort(([a], [b]) => rank(a) - rank(b));
            }
            return (
              <${TabsContent} key={tabValue} value={tabValue} className="mt-[18px]">
                {cards.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-center">
                    <${GitBranch} className="mb-4 h-10 w-10 text-muted-foreground/30" />
                    <p className="text-sm text-muted-foreground">No relations found</p>
                  </div>
                ) : (
                  <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr))]">
                    {cards.map(([fromModel, rels]) => (
                      <${RelationModelCard}
                        key={fromModel}
                        fromModel={fromModel}
                        rels={rels}
                        connectedModels={connectedModels}
                        selected={selectedModel === fromModel}
                        onSelectModel={selectModel}
                        onHoverModel={selectedModel ? undefined : setHoveredModel}
                      />
                    ))}
                  </div>
                )}
              </${TabsContent}>
            );
          })}
        </${Tabs}>
      )}

      {!loading && databaseOnly.length > 0 && (
        <${Card} className="p-[18px]">
          <h2 className="text-sm font-semibold">Foreign keys only the database has</h2>
          <p className="mb-2.5 mt-1 text-[11px] text-muted-foreground">The schema declares no relation for these, so the panel doesn't follow them.</p>
          <ul>
            {databaseOnly.map(({ table, model, foreignKey }, i) => {
              const key = foreignKey.verified!;
              return (
                <li key={i} className="flex items-start gap-2.5 border-t border-border/80 py-2.5 font-mono text-xs">
                  <span className="min-w-0 flex-1 break-words">
                    <span className="font-semibold">{model ?? table}</span>
                    <span className="text-muted-foreground">
                      {" (" + key.columns.join(", ") + ") → " + key.references.table + (key.references.columns ? "(" + key.references.columns.join(", ") + ")" : "")}
                      {key.onDelete ? " ON DELETE " + key.onDelete : ""}
                      {key.onUpdate ? " ON UPDATE " + key.onUpdate : ""}
                    </span>
                  </span>
                  <${ProvenanceBadge} status={foreignKey.status} />
                </li>
              );
            })}
          </ul>
        </${Card}>
      )}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeRelationsContent;
