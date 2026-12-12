import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react")
const useMemo = imp("useMemo@react")
const useRef = imp("useRef@react")
const useState = imp("useState@react")
const useRouter = imp("useRouter@next/navigation")
const useSearchParams = imp("useSearchParams@next/navigation")
const PresetSettings = imp("t:PresetSettings@@/lib/presets/contract")
const PresetSource = imp("t:PresetSource@@/lib/presets/sources")
const TableAddress = imp("t:TableAddress@@/lib/presets/table-state")
const readTableAddress = imp("readTableAddress@@/lib/presets/table-state")
const tableAddressQuery = imp("tableAddressQuery@@/lib/presets/table-state")

/**
 * A table's settings, held in its address (lib/presets/table-state.ts): the model tables and the
 * Database View pages read them here and change them through it, so search, filters, sorting,
 * columns, page size and the applied preset move together.
 */
export const writeUseTableSettings = () => code`
export interface TableSettings {
  /** Its columns are empty until the table's source is known. */
  address: ${TableAddress};
  /** The search box's text; reaches the address (and the rows) after a short pause. */
  searchInput: string;
  setSearchInput: (text: string) => void;
  /** Changes some settings, keeping the page unless one is given. Keeps the applied preset (it may become modified). */
  change: (patch: Partial<${PresetSettings}>, page?: number) => void;
  goPage: (page: number) => void;
  /** Shows other settings from page 1, applied from \`presetId\` or from no preset. */
  apply: (settings: ${PresetSettings}, presetId: string | null) => void;
  /** Links the settings on screen to a preset, or to none, without changing them. */
  associate: (presetId: string | null) => void;
}

const SEARCH_PAUSE_MS = 300;

/** \`path\` is the table's own page, without a query; null while it isn't known. */
export function useTableSettings(source: ${PresetSource} | null, path: string | null): TableSettings {
  const router = ${useRouter}();
  const searchParams = ${useSearchParams}();
  const address = ${useMemo}(() => ${readTableAddress}(searchParams, source), [searchParams, source]);
  const urlSearch = address.settings.search;
  const [searchInput, setSearchInput] = ${useState}(urlSearch);

  // Deferred work (the search pause) acts on the address as it is then, not as it was.
  const columnsParam = searchParams.get("columns");
  const latest = ${useRef}({ address, source, path, columnsParam });
  latest.current = { address, source, path, columnsParam };

  const go = (next: ${TableAddress}, mode: "push" | "replace" = "push") => {
    const current = latest.current;
    if (current.path === null) return;
    router[mode](current.path + "?" + ${tableAddressQuery}(next, current.source, current.columnsParam));
  };

  const change = (patch: Partial<${PresetSettings}>, page?: number) => {
    const current = latest.current.address;
    go({ ...current, page: page ?? current.page, settings: { ...current.settings, ...patch } });
  };

  // The address changed elsewhere (a preset applied, history navigation): the box follows it.
  ${useEffect}(() => setSearchInput(urlSearch), [urlSearch]);

  ${useEffect}(() => {
    if (searchInput === urlSearch) return;
    const timer = setTimeout(() => change({ search: searchInput }, 1), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  return {
    address,
    searchInput,
    setSearchInput,
    change,
    goPage: (page) => change({}, page),
    apply: (settings, presetId) => go({ page: 1, settings, presetId }),
    associate: (presetId) => go({ ...latest.current.address, presetId }, "replace"),
  };
}
`.toString({ prefix: '"use client";' });

export default writeUseTableSettings;
