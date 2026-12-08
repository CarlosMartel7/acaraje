import { code, imp } from "ts-poet";

const Kysely = imp("t:Kysely@kysely");
const sql = imp("sql@kysely");
const AuditAction = imp("t:AuditAction@@/lib/audit/contract");
const AUDIT_SOURCE_PANEL = imp("AUDIT_SOURCE_PANEL@@/lib/audit/contract");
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

// The marker row's columns, in the order the statements bind them.
const markerInsert = (dialect: Dialect, placeholders: [string, string, string]) =>
  `INSERT INTO ${q(dialect, "AuditLogs")} (${["tableName", "operation", "action", "actor", "source", "captureMode", "affectedCount", "payload"]
    .map((column) => q(dialect, column))
    .join(", ")}) VALUES ('', 'CONTEXT', ${placeholders.join(", ")}, '', 0, '{"version":1,"fields":[]}')`;

// The marker insert as a Kysely sql\`\` statement binding the context's values.
function kyselyMarkerInsert(dialect: Dialect) {
  const [before, afterAction, afterActor, rest] = markerInsert(dialect, ["\u0000", "\u0000", "\u0000"])
    .replace(/`/g, "\\`")
    .split("\u0000");
  return code`await ${sql}\`${before}\${context.action}${afterAction}\${context.actor}${afterActor}\${${AUDIT_SOURCE_PANEL}}${rest}\`.execute(trx);`;
}

const markerDelete = (dialect: Dialect) => `DELETE FROM ${q(dialect, "AuditLogs")} WHERE ${q(dialect, "operation")} = 'CONTEXT'`;

// What both flavors share: the context itself and how it reaches the triggers.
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

// How the context reaches the triggers: a marker row in AuditLogs (operation 'CONTEXT') inserted
// at the start of the transaction and deleted before it commits. Uncommitted rows are visible only
// to their own transaction, so a trigger that finds a marker has found its own transaction's: the
// context can't outlive the transaction or follow a reused connection to its next user, whether
// the transaction commits or rolls back. If the marker can't be removed, the change is rolled back.
// Without an AuditLogs table there is nothing to record and no marker is written.

/** Thrown when the context marker couldn't be removed: the transaction is rolled back. */
export class AuditContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuditContextError";
  }
}

const isPresent = (value: unknown) => value === true || Number(value) > 0;
`;

/**
 * lib/audit/context.ts: carries the panel's audit context into a write's transaction, for the
 * project's client (Kysely or Prisma) and database.
 */
export const writeAuditContext = (orm: "prisma" | "pure-sql", dialect: Dialect) => {
  if (orm === "pure-sql") {
    return code`
${shared}

/**
 * Starts the context inside an open Kysely transaction. Returns whether a marker was written
 * (false without an AuditLogs table); pass it to closeAuditContext before the transaction commits.
 */
export async function openAuditContext(trx: ${Kysely}<any>, context: AuditContext): Promise<boolean> {
  const { rows } = await ${sql}.raw<{ present: unknown }>(${JSON.stringify(PRESENCE_SQL[dialect])}).execute(trx);
  if (!isPresent(rows[0]?.present)) return false;
  ${kyselyMarkerInsert(dialect)}
  return true;
}

/** Ends the context: removes the marker, or throws so the transaction rolls back. */
export async function closeAuditContext(trx: ${Kysely}<any>, opened: boolean): Promise<void> {
  if (!opened) return;
  const result = await ${sql}.raw(${JSON.stringify(markerDelete(dialect))}).execute(trx);
  if (Number(result.numAffectedRows ?? 0) !== 1) throw new AuditContextError("The audit context of this change couldn't be closed");
}

/** Runs \`work\` in one transaction that carries \`context\` to the audit triggers. */
export function withAuditContext<T>(db: ${Kysely}<any>, context: AuditContext, work: (trx: ${Kysely}<any>) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (trx) => {
    const opened = await openAuditContext(trx, context);
    const result = await work(trx);
    await closeAuditContext(trx, opened);
    return result;
  });
}
`;
  }

  const placeholders: [string, string, string] = dialect === "postgresql" ? ["$1", "$2", "$3"] : ["?", "?", "?"];
  return code`
${shared}

/** How long a panel write's transaction may take, triggers included (Prisma's default is 5 seconds). */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 60_000 };

/**
 * Starts the context inside an open Prisma interactive transaction (\`tx\`). Returns whether a
 * marker was written (false without an AuditLogs table); pass it to closeAuditContext before the
 * transaction commits.
 */
export async function openAuditContext(tx: any, context: AuditContext): Promise<boolean> {
  const rows: { present: unknown }[] = await tx.$queryRawUnsafe(${JSON.stringify(PRESENCE_SQL[dialect])});
  if (!isPresent(rows[0]?.present)) return false;
  await tx.$executeRawUnsafe(${JSON.stringify(markerInsert(dialect, placeholders))}, context.action, context.actor, ${AUDIT_SOURCE_PANEL});
  return true;
}

/** Ends the context: removes the marker, or throws so the transaction rolls back. */
export async function closeAuditContext(tx: any, opened: boolean): Promise<void> {
  if (!opened) return;
  const deleted = await tx.$executeRawUnsafe(${JSON.stringify(markerDelete(dialect))});
  if (Number(deleted) !== 1) throw new AuditContextError("The audit context of this change couldn't be closed");
}

/** Runs \`work\` in one interactive transaction that carries \`context\` to the audit triggers. */
export function withAuditContext<T>(prisma: ${PrismaClient}, context: AuditContext, work: (tx: ${Prisma}.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const opened = await openAuditContext(tx, context);
    const result = await work(tx);
    await closeAuditContext(tx, opened);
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
