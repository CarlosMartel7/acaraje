import { code, imp } from "ts-poet";

const cn = imp("cn@@/lib/utils")
const useState = imp("useState@react")
const ChevronDown = imp("ChevronDown@lucide-react")
const Card = imp("Card@@/components/ui/card")
const Tooltip = imp("Tooltip@@/components/ui/tooltip")
const TooltipContent = imp("TooltipContent@@/components/ui/tooltip")
const TooltipTrigger = imp("TooltipTrigger@@/components/ui/tooltip")
const Table = imp("Table@@/components/ui/table")
const TableBody = imp("TableBody@@/components/ui/table")
const TableCell = imp("TableCell@@/components/ui/table")
const TableHead = imp("TableHead@@/components/ui/table")
const TableHeader = imp("TableHeader@@/components/ui/table")
const TableRow = imp("TableRow@@/components/ui/table")

/**
 * components/routes/schemas/metadata.tsx: a table's keys, constraints and indexes as the schema
 * declares them and as the last catalog read verified them. Everything comes from the published
 * snapshot; nothing here reads the database. The card starts collapsed to its header.
 */
export const writeSchemaMetadata = () => code`
const PROVENANCE: Record<SchemaMetadata.Provenance, { label: string; tone: string; description: string }> = {
  match: { label: "verified", tone: "bg-success/15 text-success", description: "Declared in the schema and confirmed in the database." },
  differs: { label: "differs", tone: "bg-warning/15 text-warning", description: "Declared in the schema, but the database has it differently." },
  "declared-only": { label: "schema only", tone: "bg-destructive/15 text-destructive", description: "Declared in the schema, but the database doesn't have it." },
  "verified-only": { label: "database only", tone: "bg-info/15 text-info", description: "In the database, but not declared in the schema." },
  unverified: { label: "unverified", tone: "bg-secondary text-muted-foreground", description: "Declared in the schema; the database catalog hasn't confirmed it." },
};

export function ProvenanceBadge({ status, differences = [] }: { status: SchemaMetadata.Provenance; differences?: string[] }) {
  const { label, tone, description } = PROVENANCE[status];
  return (
    <${Tooltip}>
      <${TooltipTrigger} asChild>
        <span tabIndex={0} className={${cn}("inline-block flex-shrink-0 rounded-md px-2 py-[3px] font-mono text-[10px]", tone)}>
          {label}
        </span>
      </${TooltipTrigger}>
      <${TooltipContent}>
        {description}
        {differences.length > 0 && <> Differs in: {differences.join(", ")}.</>}
      </${TooltipContent}>
    </${Tooltip}>
  );
}

/** "Verified 2026-12-07 16:00" or why the declarations aren't verified. */
export function VerificationNote({ verification, className }: { verification: SchemaMetadata.Verification; className?: string }) {
  return (
    <p className={${cn}("text-[11px] text-muted-foreground", className)}>
      {verification.status === "verified"
        ? <>Verified against the {verification.dialect} catalog on {new Date(verification.verifiedAt).toLocaleString()}.</>
        : <>Not verified: {verification.reason} The schema's declarations are shown as they are written.</>}
    </p>
  );
}

const columnsLabel = (columns: string[]) => "(" + columns.join(", ") + ")";

function shownValue<T>(item: SchemaMetadata.Compared<T>): T {
  return (item.verified ?? item.declared)!;
}

/** Shows both values of a detail the database has differently from the schema. */
function Differing({ declared, verified }: { declared: React.ReactNode; verified: React.ReactNode }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span><span className="text-muted-foreground">schema </span>{declared}</span>
      <span><span className="text-muted-foreground">database </span>{verified}</span>
    </span>
  );
}

function detail<T>(item: SchemaMetadata.Compared<T>, key: string, render: (value: T) => React.ReactNode) {
  if (item.status === "differs" && item.differences.includes(key) && item.declared && item.verified) {
    return <Differing declared={render(item.declared)} verified={render(item.verified)} />;
  }
  return render(shownValue(item));
}

const orNone = (value: string | null) => (value === null ? <span className="text-muted-foreground">none</span> : value);

function Section({ title, count, unavailable, children }: { title: string; count: number; unavailable?: SchemaMetadata.Unavailable; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold">
        {title} <span className="font-normal text-muted-foreground">{count}</span>
      </h4>
      {unavailable && (
        <p className="rounded-md bg-secondary px-3 py-2 text-[11px] text-muted-foreground">
          {unavailable.kind === "unsupported" ? "This database doesn't report these details" : "These details couldn't be read"}: {unavailable.reason}
        </p>
      )}
      {count === 0 && !unavailable ? <p className="text-[11px] text-muted-foreground">None.</p> : children}
    </div>
  );
}

function ObjectRow({ item, name, children }: { item: SchemaMetadata.Compared<unknown>; name: string | null; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 py-2.5 font-mono text-xs">
      <div className="min-w-0 flex-1 space-y-1">
        {name && <div className="truncate font-semibold text-foreground">{name}</div>}
        <div className="break-words text-muted-foreground">{children}</div>
      </div>
      <ProvenanceBadge status={item.status} differences={item.differences} />
    </li>
  );
}

function indexColumn(column: SchemaMetadata.IndexColumn) {
  return (column.expression ?? column.column ?? "?") + (column.direction ? " " + column.direction : "");
}

function referentialActions(key: SchemaMetadata.ForeignKey) {
  const actions = [key.onDelete && "ON DELETE " + key.onDelete, key.onUpdate && "ON UPDATE " + key.onUpdate].filter(Boolean);
  return actions.length ? actions.join(" ") : "no actions declared";
}

function references(key: SchemaMetadata.ForeignKey) {
  const table = (key.references.schema ? key.references.schema + "." : "") + key.references.table;
  return table + (key.references.columns ? columnsLabel(key.references.columns) : "");
}

export function SchemaTableMetadata({ table, snapshot }: { table: SchemaMetadata.TableMetadata; snapshot: SchemaMetadata.Snapshot }) {
  const unavailable = (section: SchemaMetadata.CatalogSection) => snapshot.unavailable.find((entry) => entry.section === section);
  const keys = [...(table.primaryKey ? [{ kind: "primary key", item: table.primaryKey }] : []), ...table.uniques.map((item) => ({ kind: "unique", item }))];
  const [open, setOpen] = ${useState}(false);
  const contentId = "database-metadata-" + (table.schema ? table.schema + "-" : "") + table.name;

  return (
    <${Card} className="space-y-5 p-[18px]">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-sm font-semibold">
            <button
              type="button"
              onClick={() => setOpen((value) => !value)}
              aria-expanded={open}
              aria-controls={contentId}
              className="flex items-center gap-1.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <${ChevronDown} className={${cn}("h-3.5 w-3.5 text-muted-foreground transition-transform duration-200", !open && "-rotate-90")} />
              Database metadata
            </button>
          </h3>
          <span className="font-mono text-[11px] text-muted-foreground">{(table.schema ? table.schema + "." : "") + table.name}</span>
          <ProvenanceBadge status={table.status} />
        </div>
        <VerificationNote verification={snapshot.verification} />
      </div>

      {open && (
        <div id={contentId} className="space-y-5">

          <Section title="Columns" count={table.columns.length} unavailable={unavailable("generated")}>
            <${Table}>
              <${TableHeader}>
                <${TableRow}>
                  <${TableHead}>Column</${TableHead}>
                  <${TableHead}>Type</${TableHead}>
                  <${TableHead}>Null</${TableHead}>
                  <${TableHead}>Default or expression</${TableHead}>
                  <${TableHead} className="text-right">Source</${TableHead}>
                </${TableRow}>
              </${TableHeader}>
              <${TableBody}>
                {table.columns.map((column) => {
                  const value = shownValue(column);
                  return (
                    <${TableRow} key={value.name}>
                      <${TableCell} className="font-mono text-xs">
                        {value.name}
                        {value.field && value.field !== value.name && <span className="ml-1.5 text-muted-foreground">({value.field})</span>}
                      </${TableCell}>
                      <${TableCell} className="font-mono text-xs">{detail(column, "type", (c) => c.type ?? "?")}</${TableCell}>
                      <${TableCell} className="font-mono text-xs">{detail(column, "nullable", (c) => (c.nullable ? "yes" : "no"))}</${TableCell}>
                      <${TableCell} className="whitespace-normal break-words font-mono text-xs">
                        {value.generated !== null || column.differences.includes("generated")
                          ? detail(column, "generated", (c) => (c.generated === null ? orNone(null) : "GENERATED AS (" + c.generated + ")"))
                          : detail(column, column.differences.includes("autoIncrement") ? "autoIncrement" : "default", (c) => orNone(c.autoIncrement && c.default === null ? "auto increment" : c.default))}
                      </${TableCell}>
                      <${TableCell} className="text-right">
                        <ProvenanceBadge status={column.status} differences={column.differences} />
                      </${TableCell}>
                    </${TableRow}>
                  );
                })}
              </${TableBody}>
            </${Table}>
          </Section>

          <Section title="Keys" count={keys.length}>
            <ul className="divide-y divide-border">
              {keys.map(({ kind, item }, i) => (
                <ObjectRow key={i} item={item} name={shownValue(item).name}>
                  {kind} {detail(item, "columns", (k) => columnsLabel(k.columns))}
                </ObjectRow>
              ))}
            </ul>
          </Section>

          <Section title="Foreign keys" count={table.foreignKeys.length}>
            <ul className="divide-y divide-border">
              {table.foreignKeys.map((item, i) => (
                <ObjectRow key={i} item={item} name={shownValue(item).name}>
                  {columnsLabel(shownValue(item).columns)} → {detail(item, "references", references)}
                  <div>{detail(item, item.differences.includes("onDelete") ? "onDelete" : "onUpdate", referentialActions)}</div>
                </ObjectRow>
              ))}
            </ul>
          </Section>

          <Section title="Checks" count={table.checks.length} unavailable={unavailable("checks")}>
            <ul className="divide-y divide-border">
              {table.checks.map((item, i) => (
                <ObjectRow key={i} item={item} name={shownValue(item).name}>
                  {item.status === "differs" && item.declared && item.verified ? (
                    <Differing declared={"CHECK (" + item.declared.expression + ")"} verified={"CHECK (" + item.verified.expression + ")"} />
                  ) : (
                    "CHECK (" + shownValue(item).expression + ")"
                  )}
                </ObjectRow>
              ))}
            </ul>
          </Section>

          <Section title="Indexes" count={table.indexes.length}>
            <ul className="divide-y divide-border">
              {table.indexes.map((item, i) => (
                <ObjectRow key={i} item={item} name={shownValue(item).name}>
                  {detail(item, "unique", (index) => (index.unique ? "unique " : ""))}
                  {detail(item, item.differences.includes("direction") ? "direction" : "columns", (index) => "(" + index.columns.map(indexColumn).join(", ") + ")")}
                  {shownValue(item).method && <> using {detail(item, "method", (index) => index.method ?? "default")}</>}
                  {(shownValue(item).predicate || item.differences.includes("predicate")) && (
                    <div>WHERE {detail(item, "predicate", (index) => orNone(index.predicate))}</div>
                  )}
                </ObjectRow>
              ))}
            </ul>
          </Section>

          {table.unparsed.length > 0 && (
            <Section title="Declarations not interpreted" count={table.unparsed.length}>
              <p className="text-[11px] text-muted-foreground">Kept as written; they aren't compared with the database.</p>
              <ul className="divide-y divide-border">
                {table.unparsed.map((text, i) => (
                  <li key={i} className="whitespace-pre-wrap break-words py-2.5 font-mono text-xs text-muted-foreground">
                    {text}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      )}
    </${Card}>
  );
}
`.toString({ prefix: '"use client";' });

export default writeSchemaMetadata;
