import { code, imp } from "ts-poet";

const ReversalRequest = imp("t:ReversalRequest@@/lib/crud/reversals");
const ReversalOutcome = imp("t:ReversalOutcome@@/lib/crud/reversals");
const ReversalStore = imp("t:ReversalStore@@/lib/crud/reversals");
const ReversalModel = imp("t:ReversalModel@@/lib/crud/reversals");
const reversalModel = imp("reversalModel@@/lib/crud/reversals");
const recordVersion = imp("recordVersion@@/lib/crud/duplication");
const AuditContext = imp("t:AuditContext@@/lib/audit/context");
const RecordedAuditEvent = imp("t:RecordedAuditEvent@@/lib/audit/context");
const UNDO_HEADER = imp("UNDO_HEADER@@/lib/crud/undo-contract");
const UNDO_WINDOW_MS = imp("UNDO_WINDOW_MS@@/lib/crud/undo-contract");
const UNDO_HOLD_MS = imp("UNDO_HOLD_MS@@/lib/crud/undo-contract");
const UndoTicket = imp("t:UndoTicket@@/lib/crud/undo-contract");

/**
 * lib/crud/undo-contract.ts: what the server and the browser share about Undo (the header, the
 * windows, the ticket), free of server code so client components can import it.
 */
export const writeUndoContract = () => code`
/** How long the toast offers Undo, in milliseconds, while the pointer or focus isn't on it. */
export const UNDO_WINDOW_MS = 5_000;

/**
 * How long the server keeps an Undo redeemable, in milliseconds: the longest a toast paused under
 * the pointer can keep offering it. The toast stops offering Undo before then.
 */
export const UNDO_HOLD_MS = 60_000;

/**
 * The REST header of an undoable write: a request asks for Undo with the value "1", and the
 * response answers with its UndoTicket as JSON (absent when the write can't be undone). Nothing is
 * kept for a request that doesn't ask.
 */
export const UNDO_HEADER = "X-Acaraje-Undo";

/** What the browser receives for an undoable write: an opaque id and the windows it is good for. */
export interface UndoTicket {
  id: string;
  /** How long to offer Undo, from when the write's answer arrives. */
  windowMs: number;
  /** How long the server accepts it, from when it answered: a paused toast must stop offering it before then. */
  holdMs: number;
}

/** A REST response header's ticket, or null when it carries none (or something else). */
export function readUndoTicket(header: string | null): UndoTicket | null {
  if (!header) return null;
  try {
    const ticket = JSON.parse(header) as Partial<UndoTicket>;
    return typeof ticket.id === "string" && typeof ticket.windowMs === "number" && typeof ticket.holdMs === "number"
      ? { id: ticket.id, windowMs: ticket.windowMs, holdMs: ticket.holdMs }
      : null;
  } catch {
    return null;
  }
}
`;

/**
 * lib/crud/undo.ts: short-lived Undo actions for single-record writes. A write that can be undone
 * safely leaves its inverse here, in the server's memory, under a random opaque id bound to the
 * account that made it; the browser only ever receives that id (an UndoTicket). Redeeming it runs
 * the inverse once, as an Undo (lib/crud/reversals.ts), which stops if the record changed since.
 *
 * The data never reaches the database or the browser, and it is discarded when redeemed or when it
 * expires. It lives in this server process: a panel served by several processes or instances
 * redeems an Undo only on the one that issued it, and refuses it elsewhere as no longer available.
 * Nothing is added to the project's schema.
 */
export const writeUndo = () => code`
export { UNDO_HEADER, UNDO_HOLD_MS, UNDO_WINDOW_MS } from "@/lib/crud/undo-contract";
export type { UndoTicket } from "@/lib/crud/undo-contract";

/** The most Undo actions kept at once; the oldest is discarded first. */
export const MAX_PENDING_UNDOS = 1_000;

/** Whether a REST write asks for Undo: its request carries UNDO_HEADER with the value "1". */
export function wantsUndo(req: Request): boolean {
  return req.headers.get(${UNDO_HEADER}) === "1";
}

/** The REST response headers carrying \`ticket\`: none when the write can't be undone. */
export function undoHeaders(ticket: ${UndoTicket} | null): Record<string, string> {
  return ticket ? { [${UNDO_HEADER}]: JSON.stringify(ticket) } : {};
}

/** The inverse an Undo runs: a reversal without its action and actor, which redemption supplies. */
export type UndoableReversal = Omit<${ReversalRequest}, "action" | "actor">;

/** A refused redemption, with the HTTP status and tRPC code to report it with. Its message is safe to show. */
export class UndoError extends Error {
  readonly trpcCode: "NOT_FOUND" | "FORBIDDEN";
  constructor(readonly status: 403 | 404, message: string) {
    super(message);
    this.name = "UndoError";
    this.trpcCode = status === 403 ? "FORBIDDEN" : "NOT_FOUND";
  }
}

interface PendingUndo {
  actor: string;
  reversal: UndoableReversal;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
}

// Kept on globalThis, like the Prisma client, so every route bundle and dev reload shares it.
const holder = globalThis as unknown as { acarajeUndoActions?: Map<string, PendingUndo> };
const pending = (holder.acarajeUndoActions ??= new Map());

function discard(id: string): void {
  const entry = pending.get(id);
  if (!entry) return;
  clearTimeout(entry.timer);
  pending.delete(id);
}

/**
 * Keeps \`reversal\` redeemable by \`actor\` for UNDO_HOLD_MS and answers with its ticket. Null
 * without a verified account: an Undo always belongs to one.
 */
export function issueUndo(actor: string | null, reversal: UndoableReversal, now = Date.now()): ${UndoTicket} | null {
  if (!actor) return null;
  // The oldest go first (a Map keeps insertion order), so memory stays bounded.
  while (pending.size >= MAX_PENDING_UNDOS) discard(pending.keys().next().value!);
  // 192 random bits from Web Crypto (Node and every edge runtime), as hex.
  const id = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const timer = setTimeout(() => pending.delete(id), ${UNDO_HOLD_MS});
  // The timer only discards data: it never keeps the server process alive.
  (timer as { unref?: () => void }).unref?.();
  pending.set(id, { actor, reversal, expiresAt: now + ${UNDO_HOLD_MS}, timer });
  return { id, windowMs: ${UNDO_WINDOW_MS}, holdMs: ${UNDO_HOLD_MS} };
}

/**
 * Takes an Undo for \`actor\` to run, at most once: from then on its id names nothing, whatever the
 * outcome, so a replayed or concurrent request is refused. Another account's request is refused
 * without using it up.
 */
export function claimUndo(id: string, actor: string | null, now = Date.now()): UndoableReversal {
  const entry = pending.get(id);
  if (!entry || entry.expiresAt <= now) {
    discard(id);
    throw new UndoError(404, "This Undo is no longer available: it expired or was already used.");
  }
  if (!actor || entry.actor !== actor) throw new UndoError(403, "This Undo belongs to another account.");
  discard(id);
  return entry.reversal;
}

/** Redeems an Undo as \`actor\`, running its inverse with \`reverse\` (the project's client adapter). */
export async function redeemUndo(
  id: string,
  actor: string | null,
  reverse: (request: ${ReversalRequest}) => Promise<${ReversalOutcome}>,
): Promise<${ReversalOutcome}> {
  const reversal = claimUndo(id, actor);
  return reverse({ ...reversal, action: "Undo", actor });
}

/** The single-record write an Undo would reverse, as the client stored it. */
export type UndoableChange =
  | { operation: "INSERT"; after: Record<string, unknown> }
  | { operation: "UPDATE"; before: Record<string, unknown>; after: Record<string, unknown> }
  | { operation: "DELETE"; before: Record<string, unknown>; related: string[] };

// Two stored values are the same when their JSON forms are (dates, decimals and bigints included).
const same = (a: unknown, b: unknown) => recordVersion({ v: a }) === recordVersion({ v: b });

/**
 * The inverse of one write, or null when it can't be undone safely and completely:
 *   INSERT  removes the created record, if it is unchanged when Undo runs (and nothing refers to it then)
 *   UPDATE  puts back the values the edit changed, if the record is unchanged since; not when the
 *           edit changed the key or a credential or binary value, which the panel never keeps
 *   DELETE  recreates the record with its original key and values; not when other records
 *           referred to it (the delete may have removed or detached them), nor when it held a
 *           credential or binary value
 * Values the database sets on every write (updatedAt and similar) are left to it on an UPDATE.
 */
export function planUndo(modelName: string, change: UndoableChange, originalEventId: number | null = null): UndoableReversal | null {
  const found = ${reversalModel}(modelName);
  if (!found.ok) return null;
  const model: ${ReversalModel} = found.model;
  const key = model.keyColumn;
  const base = { model: model.name, originalEventId };

  if (change.operation === "INSERT") {
    const id = change.after[key];
    if (id === null || id === undefined) return null;
    return { ...base, id: String(id), write: { operation: "DELETE" }, expectedVersion: ${recordVersion}(change.after) };
  }

  if (change.operation === "UPDATE") {
    const { before, after } = change;
    if (!same(before[key], after[key])) return null;
    const values: Record<string, unknown> = {};
    for (const column of model.plan.columns) {
      if (column.key === key || same(before[column.key], after[column.key])) continue;
      if (model.sensitive.has(column.key)) return null;
      if (model.recalculated.has(column.key)) continue;
      values[column.key] = before[column.key];
    }
    if (Object.keys(values).length === 0) return null;
    return { ...base, id: String(after[key]), write: { operation: "UPDATE", values }, expectedVersion: ${recordVersion}(after) };
  }

  const { before, related } = change;
  if (related.length > 0 || before[key] === null || before[key] === undefined) return null;
  const values: Record<string, unknown> = {};
  for (const column of model.plan.columns) {
    const value = before[column.key];
    if (value === undefined) continue;
    if (model.sensitive.has(column.key) && value !== null) return null;
    values[column.key] = value;
  }
  return { ...base, id: String(before[key]), write: { operation: "INSERT", values } };
}

/** What one adapter reads inside a write's transaction, so the write can be undone. */
export type UndoState = Pick<${ReversalStore}, "read" | "referringRelations">;

export interface UndoableWrite<Tx, T> {
  model: string;
  /** The database operation \`write\` runs on one record. */
  operation: UndoableChange["operation"];
  /** UPDATE and DELETE: the record's key, as the client compares it. */
  id?: unknown;
  audit: ${AuditContext};
  /** Whether the caller offers Undo: only then is anything kept. */
  undoable: boolean;
  write(tx: Tx): Promise<T>;
}

/**
 * Runs one record's write in its audited transaction (\`run\`, the adapter's withAuditEvents) and,
 * when Undo is wanted and possible, keeps its inverse for the account that made it. The record
 * as it was is read inside the same transaction, just before the write. The ticket is null when
 * the write can't be undone; the write itself is never affected.
 */
export async function undoableWrite<Tx, T>(
  request: UndoableWrite<Tx, T>,
  run: (work: (tx: Tx) => Promise<T & {}>) => Promise<{ result: T & {}; events: ${RecordedAuditEvent}[] }>,
  state: (tx: Tx) => UndoState,
): Promise<{ result: T; undo: ${UndoTicket} | null }> {
  const found = request.undoable && request.audit.actor ? ${reversalModel}(request.model) : null;
  const model = found?.ok ? found.model : null;
  let change: UndoableChange | null = null;

  const { result, events } = await run(async (tx) => {
    let before: Record<string, unknown> | null = null;
    let related: string[] = [];
    if (model && request.operation !== "INSERT" && request.id !== undefined && request.id !== null) {
      const store = state(tx);
      before = await store.read(model.keyColumn, request.id);
      if (before && request.operation === "DELETE") related = await store.referringRelations(model.keyColumn, request.id, before);
    }
    const written = (await request.write(tx)) as T & {};
    if (model) {
      const after = written as unknown as Record<string, unknown>;
      if (request.operation === "INSERT") change = { operation: "INSERT", after };
      else if (before && request.operation === "UPDATE") change = { operation: "UPDATE", before, after };
      else if (before) change = { operation: "DELETE", before, related };
    }
    return written;
  });

  if (!change) return { result, undo: null };
  const original = events.find((event) => event.operation === request.operation)?.id ?? null;
  const reversal = planUndo(request.model, change, original);
  return { result, undo: reversal ? issueUndo(request.audit.actor, reversal) : null };
}

/** How many Undo actions are waiting, for tests and diagnostics. */
export function pendingUndoCount(): number {
  return pending.size;
}
`;

const prisma = imp("prisma@@/lib/prisma");
const db = imp("db@@/lib/db");
const redeemPrismaUndo = imp("redeemPrismaUndo@@/lib/crud/prisma-reversals");
const redeemKyselyUndo = imp("redeemKyselyUndo@@/lib/crud/kysely-reversals");
const NextResponse = imp("NextResponse@next/server");
const requireAuthResponse = imp("requireAuthResponse@@/lib/auth/require-auth");
const panelAuditContext = imp("panelAuditContext@@/lib/audit/actor");
const UndoError = imp("UndoError@@/lib/crud/undo");
const ReversalError = imp("ReversalError@@/lib/crud/reversals");
const reversalResponse = imp("reversalResponse@@/lib/crud/reversals");
const redeemPanelUndo = imp("redeemPanelUndo@@/lib/crud/undo-redeem");

/** lib/crud/undo-redeem.ts: redeems an Undo with the project's own client. */
export const writeUndoRedeem = (orm: "prisma" | "pure-sql", dialect: "postgresql" | "mysql" | "sqlite") => code`
/** Runs the Undo \`id\` once for \`actor\` (see redeemUndo in lib/crud/undo.ts). */
export async function redeemPanelUndo(id: string, actor: string | null) {
  return ${reversalResponse}(await ${orm === "prisma" ? code`${redeemPrismaUndo}(${prisma}, id, actor)` : code`${redeemKyselyUndo}(${db}, id, actor, ${JSON.stringify(dialect)})`});
}
`;

/**
 * app/api/undo/route.ts: POST { id } runs an Undo for the signed-in account. A refusal answers
 * { error, reason } with its status; an expired, used or unknown id is "unavailable" (404).
 */
export const writeUndoRoute = () => code`
export async function POST(req: Request) {
  const auth = await ${requireAuthResponse}();
  if (auth.error) return auth.error;

  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  if (typeof body?.id !== "string" || body.id === "") return ${NextResponse}.json({ error: "Missing Undo id" }, { status: 400 });
  try {
    const { actor } = await ${panelAuditContext}("Undo");
    return ${NextResponse}.json(await ${redeemPanelUndo}(body.id, actor));
  } catch (err) {
    if (err instanceof ${UndoError}) return ${NextResponse}.json({ error: err.message, reason: "unavailable" }, { status: err.status });
    if (err instanceof ${ReversalError}) {
      return ${NextResponse}.json({ error: err.message, reason: err.reason, fieldIssues: err.fieldIssues }, { status: err.status });
    }
    console.error("Failed to undo the change", err);
    return ${NextResponse}.json({ error: "Failed to undo the change" }, { status: 500 });
  }
}
`;

const TRPCError = imp("TRPCError@@trpc/server");
const z = imp("z@zod");
const router = imp("router@@/server/trpc/init");
const protectedProcedure = imp("protectedProcedure@@/server/trpc/init");

/**
 * server/trpc/routers/undo.ts: undo.redeem and the existing crud.redeemUndo endpoint share a
 * protected procedure. A refusal carries its reason in the error data.
 */
export const writeUndoRouter = () => code`
export const redeemUndoProcedure = ${protectedProcedure}
  .input(${z}.object({ id: ${z}.string().min(1) }))
  .mutation(async ({ input }) => {
    // Loading the CRUD router for other requests doesn't need the reversal adapters.
    const { redeemPanelUndo } = await import("@/lib/crud/undo-redeem");
    const { UndoError } = await import("@/lib/crud/undo");
    const { ReversalError } = await import("@/lib/crud/reversals");
    try {
      return await redeemPanelUndo(input.id, (await ${panelAuditContext}("Undo")).actor);
    } catch (err) {
      if (err instanceof UndoError) throw new ${TRPCError}({ code: err.trpcCode, message: err.message, cause: { reason: "unavailable" } });
      if (err instanceof ReversalError) throw new ${TRPCError}({ code: err.trpcCode, message: err.message, cause: { reason: err.reason } });
      throw err;
    }
  });

export const undoRouter = ${router}({ redeem: redeemUndoProcedure });
`;

export default writeUndo;
