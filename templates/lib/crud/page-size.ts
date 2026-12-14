import { code } from "ts-poet";

/**
 * lib/crud/page-size.ts: how many rows a list page holds. The tables offer PAGE_SIZE_OPTIONS and
 * start at DEFAULT_PAGE_SIZE, and a saved table preset (lib/presets) only holds one of the options.
 * The list endpoints (model lists and Database Views, REST and tRPC) accept any whole number up to
 * MAX_PAGE_SIZE, the largest option, and refuse anything else. Pure, so the server, the tables and
 * the presets share one rule.
 */
export const writePageSize = () => code`
/** The page sizes the tables offer, smallest first. */
export const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;

export type PageSizeOption = (typeof PAGE_SIZE_OPTIONS)[number];

/** Rows per page when nothing else is asked for. */
export const DEFAULT_PAGE_SIZE: PageSizeOption = 20;

/** The most rows one list request may ask for: the largest option. */
export const MAX_PAGE_SIZE = PAGE_SIZE_OPTIONS[PAGE_SIZE_OPTIONS.length - 1];

export function isPageSizeOption(value: unknown): value is PageSizeOption {
  return typeof value === "number" && (PAGE_SIZE_OPTIONS as readonly number[]).includes(value);
}

/** A page size from a URL or a caller: one of the options, else the default. */
export function pageSizeOptionOf(value: unknown): PageSizeOption {
  const n = typeof value === "string" ? Number(value) : value;
  return isPageSizeOption(n) ? n : DEFAULT_PAGE_SIZE;
}

/** A whole number of at least 1 (and at most \`max\`); \`fallback\` when absent, null when invalid. */
function wholeNumber(value: unknown, fallback: number, max = Number.MAX_SAFE_INTEGER): number | null {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "string" && !/^\\s*\\d+\\s*$/.test(value)) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

export type ListPaging = { ok: true; page: number; pageSize: number } | { ok: false; error: string };

/**
 * The page and page size of a list request. Absent values mean page 1 and DEFAULT_PAGE_SIZE; a
 * page that isn't a whole number of at least 1, or a page size outside 1..MAX_PAGE_SIZE, is refused.
 */
export function parseListPaging(input: { page?: unknown; pageSize?: unknown }): ListPaging {
  const page = wholeNumber(input.page, 1);
  if (page === null) return { ok: false, error: "page must be a whole number of at least 1" };
  const pageSize = wholeNumber(input.pageSize, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (pageSize === null) return { ok: false, error: "pageSize must be a whole number from 1 to " + MAX_PAGE_SIZE };
  return { ok: true, page, pageSize };
}
`;

export default writePageSize;
