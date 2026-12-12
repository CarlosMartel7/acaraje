import { code, imp } from "ts-poet";

const Popover = imp("Popover*@radix-ui/react-popover")
const ArrowDown = imp("ArrowDown@lucide-react")
const ArrowUp = imp("ArrowUp@lucide-react")
const Columns3 = imp("Columns3@lucide-react")
const Button = imp("Button@@/components/ui/button")
const Checkbox = imp("Checkbox@@/components/ui/checkbox")
const Select = imp("Select@@/components/ui/select")
const SelectContent = imp("SelectContent@@/components/ui/select")
const SelectItem = imp("SelectItem@@/components/ui/select")
const SelectTrigger = imp("SelectTrigger@@/components/ui/select")
const SelectValue = imp("SelectValue@@/components/ui/select")
const PAGE_SIZE_OPTIONS = imp("PAGE_SIZE_OPTIONS@@/lib/crud/page-size")
const PageSizeOption = imp("t:PageSizeOption@@/lib/crud/page-size")
const pageSizeOptionOf = imp("pageSizeOptionOf@@/lib/crud/page-size")
const PresetColumn = imp("t:PresetColumn@@/lib/presets/contract")
const PresetSource = imp("t:PresetSource@@/lib/presets/sources")
const defaultColumns = imp("defaultColumns@@/lib/presets/sources")
const isDefaultColumns = imp("isDefaultColumns@@/lib/presets/table-state")

/**
 * The table controls presets save beyond search, filters and sorting: which columns show and in
 * what order, and the page size. Both read the source's metadata, never the rows, so a table with
 * no results can still be configured.
 */
export const writeTableControls = () => code`
/** Shows or hides each column and moves it; one column always stays shown. */
export function ColumnsMenu({
  source,
  columns,
  onChange,
}: {
  source: ${PresetSource};
  columns: ${PresetColumn}[];
  onChange: (columns: ${PresetColumn}[]) => void;
}) {
  const labels = new Map(source.columns.map((column) => [column.key, column.label]));
  const shown = columns.filter((column) => column.visible).length;
  const move = (index: number, by: number) => {
    const next = [...columns];
    const [moved] = next.splice(index, 1);
    next.splice(index + by, 0, moved);
    onChange(next);
  };
  const toggle = (index: number, visible: boolean) => onChange(columns.map((column, i) => (i === index ? { ...column, visible } : column)));

  return (
    <${Popover}.Root>
      <${Popover}.Trigger asChild>
        <${Button} variant="outline" size="sm">
          <${Columns3} className="h-3.5 w-3.5" />
          Columns
          <span className="font-mono text-[11px] text-muted-foreground">
            {shown}/{columns.length}
          </span>
        </${Button}>
      </${Popover}.Trigger>
      <${Popover}.Portal>
        <${Popover}.Content
          align="end"
          sideOffset={6}
          className="z-50 w-72 rounded-md border border-border bg-background p-2 shadow-xl"
        >
          <div className="flex items-center justify-between px-1 pb-2">
            <span className="text-xs font-medium">Columns</span>
            <${Button}
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px]"
              disabled={${isDefaultColumns}(columns, source)}
              onClick={() => onChange(${defaultColumns}(source))}
            >
              Default columns
            </${Button}>
          </div>
          <ul className="max-h-80 space-y-0.5 overflow-y-auto" aria-label="Columns">
            {columns.map((column, index) => {
              const label = labels.get(column.key) ?? column.key;
              const lastShown = column.visible && shown === 1;
              return (
                <li key={column.key} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-accent/30">
                  <${Checkbox}
                    id={"column-" + column.key}
                    checked={column.visible}
                    disabled={lastShown}
                    title={lastShown ? "One column always stays shown" : undefined}
                    onCheckedChange={(checked) => toggle(index, checked === true)}
                  />
                  <label htmlFor={"column-" + column.key} className="min-w-0 flex-1 truncate font-mono text-xs">
                    {label}
                  </label>
                  <${Button}
                    variant="ghost"
                    size="icon-sm"
                    className="h-6 w-6"
                    aria-label={"Move " + label + " up"}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <${ArrowUp} className="h-3 w-3" />
                  </${Button}>
                  <${Button}
                    variant="ghost"
                    size="icon-sm"
                    className="h-6 w-6"
                    aria-label={"Move " + label + " down"}
                    disabled={index === columns.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <${ArrowDown} className="h-3 w-3" />
                  </${Button}>
                </li>
              );
            })}
          </ul>
        </${Popover}.Content>
      </${Popover}.Portal>
    </${Popover}.Root>
  );
}

/** Rows per page, from the sizes the tables offer. */
export function PageSizeSelect({ value, onChange }: { value: ${PageSizeOption}; onChange: (size: ${PageSizeOption}) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">
      Rows per page
      <${Select} value={String(value)} onValueChange={(next: string) => onChange(${pageSizeOptionOf}(next))}>
        <${SelectTrigger} className="h-7 w-20 font-mono text-xs" aria-label="Rows per page">
          <${SelectValue} />
        </${SelectTrigger}>
        <${SelectContent}>
          {${PAGE_SIZE_OPTIONS}.map((size) => (
            <${SelectItem} key={size} value={String(size)} className="font-mono text-xs">
              {size}
            </${SelectItem}>
          ))}
        </${SelectContent}>
      </${Select}>
    </label>
  );
}
`.toString({ prefix: '"use client";' });

export default writeTableControls;
