import { code } from "ts-poet";

export const writeQueryApi = () => code`
/** Shared fetch helpers for TanStack Query — every /api/* route replies { error } with a
 *  non-2xx status on failure, so a single ok-check covers all of them. */
export async function apiGet<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? res.statusText);
  return data as T;
}

/** A failed /api/* call: the route's { error } message, plus the HTTP status it answered with and,
 *  for a record save refused for its mapped fields, one issue per field (fieldIssues). */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldIssues?: { field: string; index?: number; message: string }[];

  constructor(message: string, status: number, fieldIssues?: { field: string; index?: number; message: string }[]) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    if (fieldIssues) this.fieldIssues = fieldIssues;
  }
}

export async function apiMutate<T>(
  url: string,
  options: { method: "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown },
): Promise<T> {
  const res = await fetch(url, {
    method: options.method,
    headers: options.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error ?? res.statusText, res.status, Array.isArray(data?.fieldIssues) ? data.fieldIssues : undefined);
  return data as T;
}
`;

export default writeQueryApi;
