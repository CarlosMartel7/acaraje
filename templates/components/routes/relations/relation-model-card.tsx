import { code, imp } from "ts-poet";

const ArrowRight = imp("ArrowRight@lucide-react")
const Table2 = imp("Table2@lucide-react")
const cn = imp("cn@@/lib/utils")
const getRelationTypeColor = imp("getRelationTypeColor@@/lib/utils")
const Card = imp("Card@@/components/ui/card")
const RELATION_COLORS = imp("RELATION_COLORS@./relations-constants")
const RELATION_LABELS = imp("RELATION_LABELS@./relations-constants")
const ProvenanceBadge = imp("ProvenanceBadge@@/components/routes/schemas/metadata")

export const writeRelationModelCard = () => code`
type RelationModelCardProps = {
  fromModel: string;
  rels: Relations.RelationMetadata[];
  connectedModels: Set<string> | null;
  selected: boolean;
  onSelectModel: (model: string | null) => void;
  onHoverModel?: (model: string | null) => void;
};

function keyDetails(rel: Relations.RelationMetadata): string | null {
  const columns = rel.columnPairs.length ? rel.columnPairs.map((pair) => pair.from + " → " + rel.to + "." + pair.to).join(", ") : null;
  const key = rel.foreignKey ? (rel.foreignKey.verified ?? rel.foreignKey.declared)! : null;
  const actions = key ? [key.onDelete && "ON DELETE " + key.onDelete, key.onUpdate && "ON UPDATE " + key.onUpdate].filter(Boolean).join(" ") : "";
  return [columns, actions].filter(Boolean).join(" · ") || null;
}

export function RelationModelCard({ fromModel, rels, connectedModels, selected, onSelectModel, onHoverModel }: RelationModelCardProps) {
  const button = ${imp("useRef@react")}<HTMLButtonElement>(null);
  ${imp("useEffect@react")}(() => {
    if (!selected) return;
    button.current?.focus({ preventScroll: true });
    button.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const dimmed = connectedModels !== null && !connectedModels.has(fromModel);

  return (
    <${Card}
      className={${cn}("cursor-pointer p-[18px] pb-2 transition-opacity duration-200",
        dimmed && "opacity-30 focus-within:opacity-100",
        selected && "border-primary bg-primary/5 ring-2 ring-primary"
      )}
      onClick={(event) => {
        const control = (event.target as Element).closest("button, [tabindex]");
        if ((control && event.currentTarget.contains(control)) || window.getSelection()?.isCollapsed === false) return;
        onSelectModel(fromModel);
      }}
      onKeyDown={(event) => { if (event.key === "Escape") onSelectModel(null); }}
    >
      <div
        className="mb-2.5 flex items-center gap-2.5"
        onMouseEnter={() => onHoverModel?.(fromModel)}
        onMouseLeave={() => onHoverModel?.(null)}
      >
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-secondary text-foreground/90">
          <${Table2} className="h-4 w-4" />
        </span>
        <h2 className="min-w-0 text-[15px] font-bold">
          <button
            ref={button}
            type="button"
            className="block max-w-full scroll-mt-24 truncate rounded-sm focus-visible:ring-2 focus-visible:ring-primary"
            aria-pressed={selected}
            title={selected ? "Clear selection" : "Group related models"}
            onClick={() => onSelectModel(fromModel)}
          >{fromModel}</button>
        </h2>
        {selected && <span className="text-xs font-medium text-primary">Selected</span>}
        <span
          className="ml-auto rounded-md bg-primary/15 px-2.5 py-1 text-[10px] font-semibold text-primary"
          title={\`\${rels.length} relation\${rels.length !== 1 ? "s" : ""}\`}
        >
          {rels.length}
        </span>
      </div>
      <ul>
        {rels.map((rel, i) => (
          <li
            key={\`\${rel.from}-\${rel.fromField}-\${rel.to}-\${i}\`}
            className="border-t border-border/80 px-3.5 py-[11px] text-[13px]"
            onMouseEnter={() => onHoverModel?.(rel.to)}
            onMouseLeave={() => onHoverModel?.(null)}
          >
            <div className="flex items-center gap-2.5">
            <span className="min-w-0 truncate font-mono text-muted-foreground">{rel.fromField}</span>
            <${ArrowRight} className={${cn}("h-3.5 w-3.5 flex-shrink-0", ${getRelationTypeColor}(rel.type))} aria-hidden="true" />
            <span className="min-w-0 truncate font-semibold text-foreground">{rel.to}</span>
            <span
              className={${cn}("ml-auto flex-shrink-0 rounded-md px-2 py-[3px] font-mono text-[10px]", ${RELATION_COLORS}[rel.type])}
              title={rel.type.replace(/-/g, " ")}
            >
              {${RELATION_LABELS}[rel.type]}
            </span>
            </div>
            {(rel.foreignKey || rel.columnPairs.length > 0) && (
              <div className="mt-1.5 flex items-start gap-2.5">
                <span className="min-w-0 flex-1 break-words font-mono text-[10px] text-muted-foreground">{keyDetails(rel)}</span>
                {rel.foreignKey && <${ProvenanceBadge} status={rel.foreignKey.status} differences={rel.foreignKey.differences} />}
              </div>
            )}
          </li>
        ))}
      </ul>
    </${Card}>
  );
}
`.toString({ prefix: '"use client";' });

export default writeRelationModelCard;
