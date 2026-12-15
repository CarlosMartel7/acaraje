import { code, imp } from "ts-poet";

const completeFilters = imp("completeFilters@@/lib/crud/resolve-filters");
const ExportFormat = imp("t:ExportFormat@@/lib/export/request");
const ExportErrorCode = imp("t:ExportErrorCode@@/lib/export/request");
const ExportColumnMode = imp("t:ExportColumnMode@@/lib/export/columns");

// Written to lib/export/download.ts: the browser side of an export. It previews the result, then
// fetches the whole file and only then hands it to the browser as a download, so a failed export
// never leaves a partial file behind.
const writeExportDownload = () => code`
/** What the list shows right now: an export holds exactly these rows, in this order. */
export interface ExportListState {
  filters: Crud.FilterGroup;
  search: string;
  sortField: string;
  sortOrder: Crud.SortOrder;
  /** The columns the table shows, in its order: what "visible" exports. Absent: the source's default visible columns. */
  columns?: string[];
}

/** Where an export is requested, and how its file is named when the server doesn't say. */
export interface ExportTarget {
  endpoint: string;
  name: string;
}

/** A model's export: /api/export/[model]. */
export function modelExportTarget(model: string): ExportTarget {
  return { endpoint: "/api/export/" + encodeURIComponent(model), name: model };
}

/** A view page's export: /api/views/export?view=<id>. */
export function viewExportTarget(view: { id: string; name: string }): ExportTarget {
  return { endpoint: "/api/views/export?view=" + encodeURIComponent(view.id), name: view.name };
}

/**
 * What previewExport and downloadExport export: a target, or a model's name. update-schema rewrites
 * this file but never a panel's components, so Export dialogs generated before export targets
 * existed still call these with the model's name, and keep working.
 */
export type ExportOf = ExportTarget | string;

function targetOf(of: ExportOf): ExportTarget {
  return typeof of === "string" ? modelExportTarget(of) : of;
}

export interface ExportChoice {
  format: ${ExportFormat};
  columns: ${ExportColumnMode};
  uuidSuffix: boolean;
}

/** A refusal or failure reported by the export route. */
export class ExportRequestError extends Error {
  readonly code: ${ExportErrorCode} | "failed";
  readonly details: Record<string, string | number>;
  constructor(message: string, code: ${ExportErrorCode} | "failed", details: Record<string, string | number> = {}) {
    super(message);
    this.name = "ExportRequestError";
    this.code = code;
    this.details = details;
  }
}

function bodyOf(list: ExportListState, choice: ExportChoice, preview: boolean) {
  return {
    ...choice,
    preview,
    // The same filters the list request sends: conditions still waiting for a value are left out.
    filters: ${completeFilters}(list.filters) ?? undefined,
    search: list.search,
    sortField: list.sortField || undefined,
    sortOrder: list.sortOrder,
    // "All fields" keeps its own columns; "visible" follows the table.
    columnKeys: choice.columns === "visible" && list.columns && list.columns.length > 0 ? list.columns : undefined,
  };
}

async function post(target: ExportTarget, body: unknown): Promise<Response> {
  const res = await fetch(target.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
  });
  if (res.ok) return res;
  const data = await res.json().catch(() => ({}));
  throw new ExportRequestError(data?.error || res.statusText || "Export failed", data?.code ?? "failed", data?.details ?? {});
}

/** How many rows the export would hold, and the server's limit. Generates nothing. */
export async function previewExport(of: ExportOf, list: ExportListState, choice: ExportChoice): Promise<{ matching: number; limit: number }> {
  const res = await post(targetOf(of), bodyOf(list, choice, true));
  return res.json();
}

function filenameOf(res: Response, fallback: string): string {
  const match = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "");
  return match ? match[1] : fallback;
}

/**
 * Generates the export and, once the whole file has arrived, starts the browser download.
 * Resolves with the number of rows the file holds.
 */
export async function downloadExport(of: ExportOf, list: ExportListState, choice: ExportChoice): Promise<{ rows: number; filename: string }> {
  const target = targetOf(of);
  const res = await post(target, bodyOf(list, choice, false));
  const blob = await res.blob();
  const filename = filenameOf(res, target.name + "." + choice.format);

  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    // Give the browser a moment to start reading the blob before releasing it.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return { rows: Number(res.headers.get("X-Export-Row-Count") ?? 0), filename };
}
`;

export default writeExportDownload;
