import { code, imp } from "ts-poet";

const AuditEventTooLargeError = imp("AuditEventTooLargeError@@/lib/audit/context");
const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const sanitizeInput = imp("sanitizeInput@@/lib/crud/resolve-filters");
const duplicateKyselyRecord = imp("duplicateKyselyRecord@@/lib/crud/kysely-duplication");
const DuplicationError = imp("DuplicationError@@/lib/crud/duplicate-records");
const withAuditContext = imp("withAuditContext@@/lib/audit/context");
const panelAuditContext = imp("panelAuditContext@@/lib/audit/actor");

export const writeReadFoo = (db: string, table: string) => {

  const body = code`
 export async function GET(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const record = await ${db}.selectFrom("${table}").selectAll().where("id", "=", id).executeTakeFirst();
    if (!record) {
      return ${NextResponse}.json({ error: "Record not found" }, { status: 404 });
    }
    return ${NextResponse}.json(record);
  } catch (err: any) {
    return ${NextResponse}.json({ error: err.message }, { status: 500 });
  }
}
  `

  return body
}

export const writeUpdateFoo = (db: string, table: string) => {

  const body = code`
export async function PUT(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const body = await req.json();
    const sanitized = ${sanitizeInput}(body);
    // .returningAll() works on Postgres and SQLite; MySQL has no RETURNING clause, so swap this
    // for a plain .execute() followed by a re-fetch on that dialect.
    const record = await ${withAuditContext}(${db}, await ${panelAuditContext}("Update"), (trx) =>
      trx
        .updateTable("${table}")
        .set(sanitized as any)
        .where("id", "=", id)
        .returningAll()
        .executeTakeFirstOrThrow(),
    );
    return ${NextResponse}.json(record);
  } catch (err: any) {
    // Nothing was changed; the message tells the user to retry in smaller batches.
    if (err instanceof ${AuditEventTooLargeError}) return ${NextResponse}.json({ error: err.message }, { status: 413 });
    return ${NextResponse}.json({ error: err.message }, { status: 500 });
  }
}
  `

  return body
}

export const writeDeleteFoo = (db: string, table: string) => {

  const body = code`
export async function DELETE(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    await ${withAuditContext}(${db}, await ${panelAuditContext}("Delete"), (trx) => trx.deleteFrom("${table}").where("id", "=", id).execute());
    return ${NextResponse}.json({ success: true });
  } catch (err: any) {
    // Nothing was changed; the message tells the user to retry in smaller batches.
    if (err instanceof ${AuditEventTooLargeError}) return ${NextResponse}.json({ error: err.message }, { status: 413 });
    return ${NextResponse}.json({ error: err.message }, { status: 500 });
  }
}
  `

  return body
}

// POST /api/crud/<Model>/<id> duplicates the record: one batch of copies, created atomically.
export const writeDuplicateFoo = (db: string, table: string, dialect: "postgresql" | "mysql" | "sqlite") => {

  const body = code`
export async function POST(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const request = await req.json().catch(() => null);
    const outcome = await ${duplicateKyselyRecord}(${db}, {
      model: ${JSON.stringify(table)},
      sourceId: id,
      request,
      dialect: ${JSON.stringify(dialect)},
      audit: await ${panelAuditContext}("Duplicate"),
    });
    return ${NextResponse}.json(outcome, { status: 201 });
  } catch (err: any) {
    // Nothing was changed; the message tells the user to retry in smaller batches.
    if (err instanceof ${AuditEventTooLargeError}) return ${NextResponse}.json({ error: err.message }, { status: 413 });
    if (err instanceof ${DuplicationError}) {
      return ${NextResponse}.json({ error: err.message, issues: err.issues }, { status: err.status });
    }
    // Unexpected: the driver's message can carry hosts, credentials or row values, so it stays in the server log.
    console.error("Failed to duplicate record", err);
    return ${NextResponse}.json({ error: "Failed to duplicate record" }, { status: 500 });
  }
}
  `

  return body
}
