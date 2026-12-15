import { code, imp } from "ts-poet";

const Handle = imp("Handle@@xyflow/react")
const Position = imp("Position@@xyflow/react")
const NodeProps = imp("t:NodeProps@@xyflow/react")
const FlowNode = imp("t:Node:FlowNode@@xyflow/react")
const Table2 = imp("Table2@lucide-react")
const Database = imp("Database@lucide-react")
const cn = imp("cn@@/lib/utils")
const CARD_WIDTH = imp("CARD_WIDTH@@/lib/schema-diagram-layout")
const CARD_HEADER_HEIGHT = imp("CARD_HEADER_HEIGHT@@/lib/schema-diagram-layout")
const CARD_ROW_HEIGHT = imp("CARD_ROW_HEIGHT@@/lib/schema-diagram-layout")
const CARD_PADDING = imp("CARD_PADDING@@/lib/schema-diagram-layout")
const cardHeight = imp("cardHeight@@/lib/schema-diagram-layout")

/**
 * components/routes/schemas/diagram-card.tsx: one model (or database-only table) of the Models
 * diagram, with every column, its type, nullability and key indicators. Each column has a handle
 * on both sides, so an edge can leave or enter a row from whichever side faces the other card;
 * the header has the same handles for edges whose column mapping is unavailable. The selection
 * emphasises a card with a ring and its linked columns with a highlight, and dims unrelated cards.
 */
export const writeDiagramCard = () => code`
export type DiagramCardData = {
  card: SchemaDiagram.Card;
  /** How the current selection treats the card: it, a card it links to, the rest, or no selection. */
  emphasis: "selected" | "related" | "dimmed" | "normal";
  /** The columns the selection links, highlighted. */
  columns: string[];
};
export type DiagramCardNode = ${FlowNode}<DiagramCardData, "card">;

export type HandleSide = "left" | "right";

/** The handle an edge attaches to: a column's, or the card header's (column null). */
export const handleId = (column: string | null, end: "source" | "target", side: HandleSide) =>
  (column === null ? "card" : "column:" + column) + ":" + end + ":" + side;

function Handles({ column }: { column: string | null }) {
  return (
    <>
      {(["source", "target"] as const).flatMap((end) =>
        (["left", "right"] as const).map((side) => (
          <${Handle}
            key={end + side}
            id={handleId(column, end, side)}
            type={end}
            position={side === "left" ? ${Position}.Left : ${Position}.Right}
            isConnectable={false}
            className="!h-1.5 !min-h-0 !w-1.5 !min-w-0 !border-0 !bg-transparent"
          />
        )),
      )}
    </>
  );
}

function KeyTag({ children, title }: { children: string; title: string }) {
  return (
    <span title={title} className="flex-shrink-0 rounded px-1 font-mono text-[9px] font-semibold leading-4 bg-primary/15 text-primary">
      {children}
    </span>
  );
}

export function DiagramCard({ data }: ${NodeProps}<DiagramCardNode>) {
  const { card, emphasis } = data;
  const highlighted = new Set(data.columns);
  const Icon = card.model === null ? ${Database} : ${Table2};
  return (
    <div
      style={{ width: ${CARD_WIDTH}, height: ${cardHeight}(card) }}
      className={${cn}(
        "overflow-hidden rounded-lg bg-card text-card-foreground shadow-sm transition-opacity",
        emphasis === "selected" ? "ring-2 ring-primary" : emphasis === "related" ? "ring-1 ring-primary/60" : "ring-1 ring-border",
        emphasis === "dimmed" && "opacity-40",
      )}
    >
      <div style={{ height: ${CARD_HEADER_HEIGHT} }} className="relative flex items-center gap-2 border-b border-border bg-secondary/60 px-3">
        <Icon className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 truncate text-[13px] font-semibold">{card.title}</span>
        {card.model !== null && card.table !== null && card.table !== card.model && (
          <span className="min-w-0 truncate font-mono text-[10px] text-muted-foreground">{card.table}</span>
        )}
        {card.model === null && <span className="ml-auto flex-shrink-0 font-mono text-[10px] text-muted-foreground">database only</span>}
        <Handles column={null} />
      </div>
      <ul style={{ paddingTop: ${CARD_PADDING} / 2, paddingBottom: ${CARD_PADDING} / 2 }}>
        {card.columns.length === 0 && (
          <li style={{ height: ${CARD_ROW_HEIGHT} }} className="flex items-center px-3 text-[11px] text-muted-foreground">No columns</li>
        )}
        {card.columns.map((column) => (
          <li key={column.name} style={{ height: ${CARD_ROW_HEIGHT} }} className={${cn}("relative flex items-center gap-1.5 px-3 text-[12px]", highlighted.has(column.name) && "bg-primary/15 text-primary")}>
            <span className="min-w-0 truncate font-mono">{column.name}</span>
            {column.primaryKey && <KeyTag title="Primary key">PK</KeyTag>}
            {column.foreignKey && <KeyTag title="Foreign key">FK</KeyTag>}
            <span className="ml-auto min-w-0 truncate pl-2 font-mono text-[11px] text-muted-foreground" title={column.nullable === null ? undefined : column.nullable ? "nullable" : "not null"}>
              {column.type ?? "unknown"}
              {column.nullable && "?"}
            </span>
            <Handles column={column.name} />
          </li>
        ))}
      </ul>
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeDiagramCard;
