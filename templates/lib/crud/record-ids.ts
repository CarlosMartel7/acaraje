import { code } from "ts-poet";

// The kind of id a Prisma model's `@id` field holds, as the CRUD routes convert it.
export type RecordIdKind = "string" | "int" | "bigint";

export function recordIdKind(model: PrismaSchema.PrismaModel): RecordIdKind {
  const id = model.fields.find((field) => field.isId);
  if (id?.type === "Int") return "int";
  if (id?.type === "BigInt") return "bigint";
  return "string";
}

/**
 * lib/crud/record-ids.ts in a Prisma panel. Ids reach the REST routes as text (the URL's [id]) or
 * as JSON values (bulk deletes), but Prisma expects the id column's own type: a number for Int, a
 * bigint for BigInt. Anything that isn't a whole number for those columns is rejected (null), so a
 * route can answer 400 instead of Prisma failing with a 500.
 */
const writeRecordIds = () => code`
const WHOLE_NUMBER = /^-?\\d+$/;

export function parseRecordId(raw: unknown, kind: "string"): string | null;
export function parseRecordId(raw: unknown, kind: "int"): number | null;
export function parseRecordId(raw: unknown, kind: "bigint"): bigint | null;
export function parseRecordId(raw: unknown, kind: "string" | "int" | "bigint"): string | number | bigint | null {
  const text = typeof raw === "number" && Number.isInteger(raw) ? String(raw) : typeof raw === "string" ? raw.trim() : null;
  if (text === null || text === "") return null;
  if (kind === "string") return typeof raw === "string" ? raw : text;
  if (!WHOLE_NUMBER.test(text)) return null;
  if (kind === "bigint") return BigInt(text);
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

/** Every id converted, or null when any of them can't be. */
export function parseRecordIds<K extends "string" | "int" | "bigint">(
  raw: unknown[],
  kind: K,
): (K extends "int" ? number : K extends "bigint" ? bigint : string)[] | null {
  const ids = raw.map((value) => parseRecordId(value, kind as any));
  return ids.some((id) => id === null) ? null : (ids as any);
}
`;

export default writeRecordIds;
