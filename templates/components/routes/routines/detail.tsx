import { code, imp } from "ts-poet";

const Braces = imp("Braces@lucide-react")
const Card = imp("Card@@/components/ui/card")
const Skeleton = imp("Skeleton@@/components/ui/skeleton")
const Table = imp("Table@@/components/ui/table")
const TableBody = imp("TableBody@@/components/ui/table")
const TableCell = imp("TableCell@@/components/ui/table")
const TableHead = imp("TableHead@@/components/ui/table")
const TableHeader = imp("TableHeader@@/components/ui/table")
const TableRow = imp("TableRow@@/components/ui/table")

export const writeRoutineDetail = () => code`
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{label}</dt>
      <dd className="break-words font-mono text-xs">{children}</dd>
    </div>
  );
}

const unknown = <span className="text-muted-foreground">not reported</span>;

export function RoutineDetail({
  detail,
  loading,
  notFound,
}: {
  detail: Routines.Detail | undefined;
  loading: boolean;
  notFound: boolean;
}) {
  if (loading) {
    return (
      <${Card} className="space-y-4 p-[18px]">
        <${Skeleton} className="h-5 w-40" />
        <${Skeleton} className="h-3 w-64" />
        <${Skeleton} className="h-40 w-full" />
      </${Card}>
    );
  }
  if (notFound || !detail) {
    return (
      <${Card} className="flex flex-col items-center justify-center px-6 py-16 text-center">
        <span className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
          <${Braces} className="h-5 w-5" />
        </span>
        <p className="text-sm font-semibold">{notFound ? "This routine isn't in the last catalog read" : "Select a routine to see its definition"}</p>
      </${Card}>
    );
  }

  const { routine } = detail;
  return (
    <div className="space-y-4">
      <${Card} className="space-y-4 p-[18px]">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="truncate font-mono text-base font-bold">{routine.name}</h2>
            <span className="rounded-md bg-primary/15 px-2 py-[3px] font-mono text-[10px] text-primary">{routine.kind}</span>
          </div>
          <p className="mt-1 break-words font-mono text-[11px] text-muted-foreground">{routine.signature}</p>
        </div>
        <dl className="grid gap-3 sm:grid-cols-3">
          <Fact label="Schema">{routine.schema ?? unknown}</Fact>
          <Fact label="Returns">{routine.returns ?? (routine.kind === "procedure" ? "nothing" : unknown)}</Fact>
          <Fact label="Language">{routine.language ?? unknown}</Fact>
        </dl>
        <p className="text-[11px] text-muted-foreground">
          As the {detail.dialect} catalog listed it on {new Date(detail.verifiedAt).toLocaleString()}.
        </p>
      </${Card}>

      <${Card} className="p-[18px]">
        <h3 className="mb-3 text-sm font-semibold">Parameters <span className="font-normal text-muted-foreground">{routine.parameters.length}</span></h3>
        {routine.parameters.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">None.</p>
        ) : (
          <${Table}>
            <${TableHeader}>
              <${TableRow}>
                <${TableHead}>Mode</${TableHead}>
                <${TableHead}>Name</${TableHead}>
                <${TableHead}>Type</${TableHead}>
              </${TableRow}>
            </${TableHeader}>
            <${TableBody}>
              {routine.parameters.map((parameter, i) => (
                <${TableRow} key={i}>
                  <${TableCell} className="font-mono text-xs">{parameter.mode}</${TableCell}>
                  <${TableCell} className="font-mono text-xs">{parameter.name ?? <span className="text-muted-foreground">unnamed</span>}</${TableCell}>
                  <${TableCell} className="font-mono text-xs">{parameter.type}</${TableCell}>
                </${TableRow}>
              ))}
            </${TableBody}>
          </${Table}>
        )}
      </${Card}>

      <${Card} className="p-[18px]">
        <h3 className="mb-3 text-sm font-semibold">Definition</h3>
        {routine.definition !== null ? (
          <pre className="max-h-[60vh] overflow-auto rounded-md bg-secondary p-3.5 font-mono text-xs leading-relaxed">{routine.definition}</pre>
        ) : (
          <p className="rounded-md bg-secondary px-3 py-2 text-[11px] text-muted-foreground">
            {detail.definitionUnavailable ? "The definition couldn't be read: " + detail.definitionUnavailable.reason : "The catalog didn't report a definition."}
          </p>
        )}
      </${Card}>
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeRoutineDetail;
