import { code, imp } from "ts-poet";

const Kysely = imp("t:Kysely@kysely");
const sql = imp("sql@kysely");
const AuditAction = imp("t:AuditAction@@/lib/audit/contract");
const AUDIT_SOURCE_PANEL = imp("AUDIT_SOURCE_PANEL@@/lib/audit/contract");
const MAX_AUDIT_PAYLOAD_BYTES = imp("MAX_AUDIT_PAYLOAD_BYTES@@/lib/audit/contract");
const AUDIT_PAYLOAD_VERSION = imp("AUDIT_PAYLOAD_VERSION@@/lib/audit/contract");
const readAuditPayload = imp("readAuditPayload@@/lib/audit/contract");
const PrismaClient = imp("t:PrismaClient@@prisma/client");
const Prisma = imp("t:Prisma@@prisma/client");

type Dialect = "postgresql" | "mysql" | "sqlite";

// The statement that tells whether the database has an AuditLogs table, per dialect. Its one row
// has a "present" column: true/1 when it has.
const PRESENCE_SQL: Record<Dialect, string> = {
  postgresql: `SELECT to_regclass('"AuditLogs"') IS NOT NULL AS "present"`,
  mysql: "SELECT COUNT(*) AS `present` FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'AuditLogs'",
  sqlite: `SELECT COUNT(*) AS "present" FROM sqlite_master WHERE type = 'table' AND name = 'AuditLogs'`,
};

const q = (dialect: Dialect, name: string) => (dialect === "mysql" ? "`" + name + "`" : `"${name}"`);

// The raw statements the Prisma flavour runs (Kysely's builder writes its own), with the
// dialect's placeholders. A pending row is one the triggers wrote in this transaction.
function prismaStatements(dialect: Dialect) {
  const t = q(dialect, "AuditLogs");
  const c = (name: string) => q(dialect, name);
  const p = (n: number) => (dialect === "postgresql" ? `$${n}` : "?");
  const columns = ["tableName", "operation", "action", "actor", "source", "captureMode", "affectedCount", "payload"].map(c).join(", ");
  const pending = `${c("id")} > ${p(1)} AND ${c("affectedCount")} = 0 AND ${c("operation")} <> 'CONTEXT'`;
  const json = dialect === "postgresql" ? `${p(8)}::jsonb` : p(8);
  return {
    insertMarker: `INSERT INTO ${t} (${columns}) VALUES ('', 'CONTEXT', ${p(1)}, ${p(2)}, ${p(3)}, '', 0, '{"version":1,"fields":[]}')`,
    markerId: `SELECT ${c("id")} FROM ${t} WHERE ${c("operation")} = 'CONTEXT'`,
    readPending: `SELECT ${["id", "tableName", "operation", "captureMode", "payload"].map(c).join(", ")} FROM ${t} WHERE ${pending} ORDER BY ${c("id")} LIMIT ${PENDING_PAGE}`,
    deletePending: `DELETE FROM ${t} WHERE ${pending}`,
    insertEvent: `INSERT INTO ${t} (${columns}) VALUES (${[1, 2, 3, 4, 5, 6, 7].map(p).join(", ")}, ${json})`,
    deleteMarker: `DELETE FROM ${t} WHERE ${c("id")} = ${p(1)}`,
  };
}

// How many pending rows are read at a time, so a large change is folded without holding every
// row's raw payload at once.
const PENDING_PAGE = 500;

// What both flavors share: the context, how it reaches the triggers, and how a transaction's
// pending rows become its events.
const shared = code`
/**
 * Who is changing data through the panel, and with which action. Carried only for the current
 * transaction: triggers record it on every event the transaction writes.
 */
export interface AuditContext {
  action: ${AuditAction};
  /** The verified account, or null when it isn't known. */
  actor: string | null;
}

/** An open context: what openAuditContext returns for closeAuditContext. */
export interface AuditContextHandle {
  context: AuditContext;
  markerId: number | bigint;
}

// How the context reaches the triggers: a marker row in AuditLogs (operation 'CONTEXT') inserted
// at the start of the transaction and deleted before it commits. Uncommitted rows are visible only
// to their own transaction, so a trigger that finds a marker has found its own transaction's: the
// context can't outlive the transaction or follow a reused connection to its next user, whether
// the transaction commits or rolls back. Without an AuditLogs table nothing is recorded and no
// marker is written.
//
// With a marker present, triggers write pending rows (affectedCount 0), one per changed record.
// Closing the context folds them into one event per table, operation and capture mode (a bulk
// delete of 300 records is one event of 300), records it with the context, and deletes the pending
// rows and the marker. A committed row never has affectedCount 0, so another transaction's events
// are never folded in. Any failure (a pending row that can't be read, an event over
// MAX_AUDIT_PAYLOAD_BYTES, a marker that can't be removed) throws, and the whole change rolls back.

/** Thrown when the context couldn't be closed: the transaction is rolled back. */
export class AuditContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuditContextError";
  }
}

/**
 * Thrown when one change would record an event larger than MAX_AUDIT_PAYLOAD_BYTES: nothing was
 * changed, and the same change made in smaller batches can be recorded. Its message says so and is
 * safe to show; handlers answer 413.
 */
export class AuditEventTooLargeError extends Error {
  readonly status = 413;
  readonly trpcCode = "PAYLOAD_TOO_LARGE";
  constructor(readonly tableName: string, readonly affectedCount: number) {
    super(
      \`This change is too large to record in the audit log (more than \${${MAX_AUDIT_PAYLOAD_BYTES} / 1024 / 1024} MiB of audited values for \${tableName}). Nothing was changed: make it again in smaller batches.\`,
    );
    this.name = "AuditEventTooLargeError";
  }
}

const isPresent = (value: unknown) => value === true || Number(value) > 0;

/** A pending row, as the triggers wrote it. */
export interface PendingAuditRow {
  id: number | bigint;
  tableName: string;
  operation: string;
  captureMode: string;
  payload: unknown;
}

/** One event to record: a group of pending rows, its payload already serialized. */
export interface FoldedAuditEvent {
  tableName: string;
  operation: string;
  captureMode: string;
  affectedCount: number;
  payload: string;
}

const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

/**
 * Folds a transaction's pending rows, in the order the triggers wrote them, into one event per
 * table, operation and capture mode. fields is every changed field in the order first recorded;
 * records (when the rows have any: Detailed, or Summary with keys) every row's records in order.
 * Throws AuditEventTooLargeError as soon as an event's payload would pass MAX_AUDIT_PAYLOAD_BYTES.
 */
export class AuditEventFolder {
  private readonly groups = new Map<string, { event: Omit<FoldedAuditEvent, "payload">; fields: string[]; records: string[] | null; bytes: number }>();
  /** How many pending rows were added. */
  count = 0;

  add(row: PendingAuditRow): void {
    const read = ${readAuditPayload}(row.payload);
    if (!read.ok) throw new AuditContextError(\`A change to \${row.tableName} couldn't be recorded: \${read.reason}\`);
    const key = JSON.stringify([row.tableName, row.operation, row.captureMode]);
    let group = this.groups.get(key);
    if (!group) {
      group = { event: { tableName: row.tableName, operation: row.operation, captureMode: row.captureMode, affectedCount: 0 }, fields: [], records: null, bytes: 64 };
      this.groups.set(key, group);
    }
    group.event.affectedCount++;
    this.count++;
    for (const field of read.payload.fields) {
      if (!group.fields.includes(field)) {
        group.fields.push(field);
        group.bytes += utf8Bytes(JSON.stringify(field)) + 1;
      }
    }
    for (const record of read.payload.records ?? []) {
      const text = JSON.stringify(record);
      (group.records ??= []).push(text);
      group.bytes += utf8Bytes(text) + 1;
    }
    if (group.bytes > ${MAX_AUDIT_PAYLOAD_BYTES}) throw new AuditEventTooLargeError(row.tableName, group.event.affectedCount);
  }

  /** The events, in the order their first change was made. */
  events(): FoldedAuditEvent[] {
    return [...this.groups.values()].map(({ event, fields, records }) => {
      const payload = \`{"version":\${${AUDIT_PAYLOAD_VERSION}},"fields":\${JSON.stringify(fields)}\${records ? \`,"records":[\${records.join(",")}]\` : ""}}\`;
      if (utf8Bytes(payload) > ${MAX_AUDIT_PAYLOAD_BYTES}) throw new AuditEventTooLargeError(event.tableName, event.affectedCount);
      return { ...event, payload };
    });
  }
}
`;

/**
 * lib/audit/context.ts: carries the panel's audit context into a write's transaction and records
 * the transaction's changes as grouped events, for the project's client (Kysely or Prisma) and
 * database.
 */
export const writeAuditContext = (orm: "prisma" | "pure-sql", dialect: Dialect) => {
  if (orm === "pure-sql") {
    return code`
${shared}

const PENDING_PAGE = ${PENDING_PAGE};

/**
 * Starts the context inside an open Kysely transaction. Returns its handle (null without an
 * AuditLogs table); pass it to closeAuditContext before the transaction commits.
 */
export async function openAuditContext(trx: ${Kysely}<any>, context: AuditContext): Promise<AuditContextHandle | null> {
  const { rows } = await ${sql}.raw<{ present: unknown }>(${JSON.stringify(PRESENCE_SQL[dialect])}).execute(trx);
  if (!isPresent(rows[0]?.present)) return null;
  await trx
    .insertInto("AuditLogs")
    .values({ tableName: "", operation: "CONTEXT", action: context.action, actor: context.actor, source: ${AUDIT_SOURCE_PANEL}, captureMode: "", affectedCount: 0, payload: '{"version":1,"fields":[]}' })
    .execute();
  // Only this transaction's marker is visible to it.
  const marker = await trx.selectFrom("AuditLogs").select("id").where("operation", "=", "CONTEXT").executeTakeFirstOrThrow();
  return { context, markerId: marker.id };
}

/**
 * Ends the context: records the transaction's changes as grouped events and removes the pending
 * rows and the marker, or throws so the transaction rolls back.
 */
export async function closeAuditContext(trx: ${Kysely}<any>, handle: AuditContextHandle | null): Promise<void> {
  if (!handle) return;
  const folder = new AuditEventFolder();
  let after = handle.markerId;
  for (;;) {
    const rows: PendingAuditRow[] = await trx
      .selectFrom("AuditLogs")
      .select(["id", "tableName", "operation", "captureMode", "payload"])
      .where("id", ">", after)
      .where("affectedCount", "=", 0)
      .where("operation", "<>", "CONTEXT")
      .orderBy("id")
      .limit(PENDING_PAGE)
      .execute();
    for (const row of rows) folder.add(row);
    if (rows.length < PENDING_PAGE) break;
    after = rows[rows.length - 1].id;
  }
  const events = folder.events();

  const pending = await trx
    .deleteFrom("AuditLogs")
    .where("id", ">", handle.markerId)
    .where("affectedCount", "=", 0)
    .where("operation", "<>", "CONTEXT")
    .executeTakeFirst();
  if (Number(pending.numDeletedRows) !== folder.count) throw new AuditContextError("The audit log of this change couldn't be recorded");
  for (const event of events) {
    await trx
      .insertInto("AuditLogs")
      .values({ ...event, action: handle.context.action, actor: handle.context.actor, source: ${AUDIT_SOURCE_PANEL} })
      .execute();
  }
  const marker = await trx.deleteFrom("AuditLogs").where("id", "=", handle.markerId).executeTakeFirst();
  if (Number(marker.numDeletedRows) !== 1) throw new AuditContextError("The audit context of this change couldn't be closed");
}

/** Runs \`work\` in one transaction that carries \`context\` to the audit triggers. */
export function withAuditContext<T>(db: ${Kysely}<any>, context: AuditContext, work: (trx: ${Kysely}<any>) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (trx) => {
    const handle = await openAuditContext(trx, context);
    const result = await work(trx);
    await closeAuditContext(trx, handle);
    return result;
  });
}
`;
  }

  const statements = prismaStatements(dialect);
  return code`
${shared}

const PENDING_PAGE = ${PENDING_PAGE};
const SQL = ${JSON.stringify(statements, null, 2)};

/** How long a panel write's transaction may take, triggers included (Prisma's default is 5 seconds). */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 60_000 };

/**
 * Starts the context inside an open Prisma interactive transaction (\`tx\`). Returns its handle
 * (null without an AuditLogs table); pass it to closeAuditContext before the transaction commits.
 */
export async function openAuditContext(tx: any, context: AuditContext): Promise<AuditContextHandle | null> {
  const rows: { present: unknown }[] = await tx.$queryRawUnsafe(${JSON.stringify(PRESENCE_SQL[dialect])});
  if (!isPresent(rows[0]?.present)) return null;
  await tx.$executeRawUnsafe(SQL.insertMarker, context.action, context.actor, ${AUDIT_SOURCE_PANEL});
  // Only this transaction's marker is visible to it.
  const [marker]: { id: number | bigint }[] = await tx.$queryRawUnsafe(SQL.markerId);
  return { context, markerId: marker.id };
}

/**
 * Ends the context: records the transaction's changes as grouped events and removes the pending
 * rows and the marker, or throws so the transaction rolls back.
 */
export async function closeAuditContext(tx: any, handle: AuditContextHandle | null): Promise<void> {
  if (!handle) return;
  const folder = new AuditEventFolder();
  let after = handle.markerId;
  for (;;) {
    const rows: PendingAuditRow[] = await tx.$queryRawUnsafe(SQL.readPending, after);
    for (const row of rows) folder.add(row);
    if (rows.length < PENDING_PAGE) break;
    after = rows[rows.length - 1].id;
  }
  const events = folder.events();

  const pending = await tx.$executeRawUnsafe(SQL.deletePending, handle.markerId);
  if (Number(pending) !== folder.count) throw new AuditContextError("The audit log of this change couldn't be recorded");
  const { action, actor } = handle.context;
  for (const event of events) {
    await tx.$executeRawUnsafe(SQL.insertEvent, event.tableName, event.operation, action, actor, ${AUDIT_SOURCE_PANEL}, event.captureMode, event.affectedCount, event.payload);
  }
  const marker = await tx.$executeRawUnsafe(SQL.deleteMarker, handle.markerId);
  if (Number(marker) !== 1) throw new AuditContextError("The audit context of this change couldn't be closed");
}

/** Runs \`work\` in one interactive transaction that carries \`context\` to the audit triggers. */
export function withAuditContext<T>(prisma: ${PrismaClient}, context: AuditContext, work: (tx: ${Prisma}.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const handle = await openAuditContext(tx, context);
    const result = await work(tx);
    await closeAuditContext(tx, handle);
    return result;
  }, TRANSACTION_OPTIONS);
}
`;
};

/**
 * lib/audit/actor.ts: the audit context of the current request, from the verified panel session.
 * Kept apart from lib/audit/context.ts so only request handlers depend on the session.
 */
export const writeAuditActor = () => code`
import { getSession } from "@/lib/auth/session";
import type { AuditAction } from "@/lib/audit/contract";
import type { AuditContext } from "@/lib/audit/context";

/**
 * How an account is recorded: the panel's username, or, in a Better Auth panel, the name the user
 * signs in with followed by their user id (the name can change, the id can't). A shared admin
 * account identifies the account, not the person using it.
 */
export function auditActor(session: { username: string; userId?: string }): string {
  return session.userId ? \`\${session.username} (\${session.userId})\` : session.username;
}

/** The context for a change the current request makes with \`action\`. */
export async function panelAuditContext(action: AuditAction): Promise<AuditContext> {
  const session = (await getSession()) as { username: string; userId?: string } | null;
  return { action, actor: session ? auditActor(session) : null };
}
`;

export default writeAuditContext;
