import { code, imp } from "ts-poet";

const Link = imp("Link=next/link");
const useEffect = imp("useEffect@react");
const useRef = imp("useRef@react");
const Button = imp("Button@@/components/ui/button");
const acarajePath = imp("acarajePath@@/lib/acaraje-routes");
const GraphNode = imp("t:GraphNode@@/lib/graph/contract");
const GraphLink = imp("t:GraphLink@@/lib/graph/contract");
const ArrowUpRight = imp("ArrowUpRight@lucide-react");
const X = imp("X@lucide-react");

export default function writeGraphDetails() {
  return code`
type Props = {
  model: string; record: ${GraphNode}; links: ${GraphLink}[]; pending: boolean; error?: string;
  focus: number; partial: boolean; onClose: () => void; onExpand: () => void;
  onFollow: (link: ${GraphLink}) => void; onRetry: () => void;
};

export function GraphDetails({ model, record, links, pending, error, focus, partial, onClose, onExpand, onFollow, onRetry }: Props) {
  const heading = ${useRef}<HTMLHeadingElement>(null);
  ${useEffect}(() => {
    if (focus > 0) heading.current?.focus({ preventScroll: true });
  }, [focus]);
  const href = ${acarajePath}("/crud/" + encodeURIComponent(model) + "/" + encodeURIComponent(record.id));

  return <aside aria-label="Record details" className="max-h-[min(70vh,740px)] overflow-auto rounded-xl border border-border bg-card p-4 text-card-foreground">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{model}</p>
        <h2 ref={heading} tabIndex={-1} className="break-words text-lg font-semibold focus-visible:outline-primary">{record.title}</h2>
      </div>
      <${Button} type="button" variant="ghost" size="icon" aria-label="Close record details" onClick={onClose}>
        <${X} className="size-4" aria-hidden="true" />
      </${Button}>
    </div>
    {record.fields.length > 0 && <dl className="my-4 space-y-2 text-sm">
      {record.fields.map((field) => <div key={field.name} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
        <dt className="break-words text-muted-foreground">{field.name}</dt>
        <dd className="break-words">{field.value ?? "—"}</dd>
      </div>)}
    </dl>}
    <div className="my-4 flex flex-wrap gap-2">
      <${Button} size="sm" variant="outline" asChild>
        <${Link} href={href}>Open record <${ArrowUpRight} className="size-3" aria-hidden="true" /></${Link}>
      </${Button}>
      <${Button} type="button" size="sm" variant="outline" onClick={onExpand} disabled={pending}>Expand node</${Button}>
    </div>
    {pending && <p role="status" className="text-sm text-muted-foreground">Loading related records…</p>}
    {error && <div role="alert" className="space-y-2 text-sm">
      <p>{error}</p><${Button} type="button" variant="outline" size="sm" onClick={onRetry}>Try again</${Button}>
    </div>}
    {partial && <p className="my-2 text-xs text-muted-foreground">Paths are partial. Expand a related record to explore further.</p>}
    {!pending && !error && (["incoming", "outgoing"] as const).map((direction) => {
      const direct = links.filter((link) => link.direction === direction);
      return <section key={direction} className="mt-4 border-t border-border pt-3">
        <h3 className="text-sm font-semibold">{direction === "incoming" ? "Incoming links" : "Outgoing links"}</h3>
        {direct.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">None returned</p> : (
          <ul className="mt-1 space-y-1">
            {direct.map((link) => <li key={JSON.stringify([link.id, link.relation])}>
              <button type="button" className="block w-full rounded-md px-2 py-2 text-left text-sm hover:bg-muted focus-visible:outline-primary"
                onClick={() => onFollow(link)}>
                <span className="block break-words font-medium">{link.title}</span>
                <span className="block text-xs text-muted-foreground">
                  {link.label}{link.outsideGroup ? " · Outside this group. Switch to All." : ""}
                </span>
              </button>
            </li>)}
          </ul>
        )}
      </section>;
    })}
  </aside>;
}
`.toString({ prefix: '"use client";' });
}
