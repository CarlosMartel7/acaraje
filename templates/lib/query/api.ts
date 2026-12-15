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

/** A failed /api/* call: the route's { error } message, plus the HTTP status it answered with,
 *  for a record save refused for its mapped fields one issue per field (fieldIssues), and for a
 *  refused reversal or Undo why (reason). */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldIssues?: { field: string; index?: number; message: string }[];
  readonly reason?: string;

  constructor(message: string, status: number, fieldIssues?: { field: string; index?: number; message: string }[], reason?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    if (fieldIssues) this.fieldIssues = fieldIssues;
    if (reason) this.reason = reason;
  }
}

export interface MutateOptions {
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
}

export async function apiMutate<T>(url: string, options: MutateOptions): Promise<T> {
  return (await apiMutateResponse<T>(url, options)).data;
}

/** apiMutate, also answering with the response's headers (an undoable write's ticket travels there). */
export async function apiMutateResponse<T>(url: string, options: MutateOptions): Promise<{ data: T; headers: Headers }> {
  const res = await fetch(url, {
    method: options.method,
    headers: { ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}), ...options.headers },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      data?.error ?? res.statusText,
      res.status,
      Array.isArray(data?.fieldIssues) ? data.fieldIssues : undefined,
      typeof data?.reason === "string" ? data.reason : undefined,
    );
  }
  return { data: data as T, headers: res.headers };
}
`;

export default writeQueryApi;
