import { code, imp } from "ts-poet";
import { RecordIdKind } from "../../../../lib/crud/record-ids";

const AuditEventTooLargeError = imp("AuditEventTooLargeError@@/lib/audit/context");
const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const sanitizeInput = imp("sanitizeInput@@/lib/crud/resolve-filters");
const duplicatePrismaRecord = imp("duplicatePrismaRecord@@/lib/crud/prisma-duplication");
const DuplicationError = imp("DuplicationError@@/lib/crud/duplicate-records");
const parseRecordId = imp("parseRecordId@@/lib/crud/record-ids");
const Prisma = imp("Prisma@@prisma/client");
const panelAuditContext = imp("panelAuditContext@@/lib/audit/actor");
const prepareMappedFields = imp("prepareMappedFields@@/lib/crud/field-writes");
const FieldValidationError = imp("FieldValidationError@@/lib/crud/field-writes");
const undoablePrismaWrite = imp("undoablePrismaWrite@@/lib/crud/prisma-reversals");
const wantsUndo = imp("wantsUndo@@/lib/crud/undo");
const undoHeaders = imp("undoHeaders@@/lib/crud/undo");

// The delegate expression ("prisma.product") as reached through a transaction client ("tx.product").
const inTransaction = (prisma: string) => prisma.replace(/^prisma\./, "tx.");

// The URL's [id] converted to the model's id type, or a 400 when it can't be.
const parsedId = (idKind: RecordIdKind) => code`
  const id = ${parseRecordId}((await params).id, ${JSON.stringify(idKind)});
  if (id === null) {
    return ${NextResponse}.json({ error: "Invalid id" }, { status: 400 });
  }
`;

export const writeReadFoo = (prisma: string, idKind: RecordIdKind) => {

  const body = code`
 export async function GET(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  ${parsedId(idKind)}

  try {
    const record = await ${prisma}.findUnique({ where: { id } });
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

export const writeUpdateFoo = (prisma: string, idKind: RecordIdKind, modelName: string) => {

  const body = code`
export async function PUT(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  ${parsedId(idKind)}

  try {
    const body = await req.json();
    // Mapped fields (file references, colors) are validated; references the record already holds are kept.
    const sanitized = {
      ...${sanitizeInput}(body),
      ...(await ${prepareMappedFields}(${JSON.stringify(modelName)}, body, { action: "update", readCurrent: () => ${prisma}.findUnique({ where: { id } }) })),
    } as ${Prisma}.${modelName}UncheckedUpdateInput;
    // Undo, when the panel offers it, is kept on the server; the response carries only its ticket.
    const { result: record, undo } = await ${undoablePrismaWrite}(prisma, {
      model: ${JSON.stringify(modelName)},
      operation: "UPDATE",
      id,
      audit: await ${panelAuditContext}("Update"),
      undoable: ${wantsUndo}(req),
      write: (tx) => ${inTransaction(prisma)}.update({ where: { id }, data: sanitized }),
    });
    return ${NextResponse}.json(record, { headers: ${undoHeaders}(undo) });
  } catch (err: any) {
    // A mapped field's value was refused: nothing was written, and each problem names its field.
    if (err instanceof ${FieldValidationError}) return ${NextResponse}.json({ error: err.message, fieldIssues: err.fieldIssues }, { status: err.status });
    // Nothing was changed; the message tells the user to retry in smaller batches.
    if (err instanceof ${AuditEventTooLargeError}) return ${NextResponse}.json({ error: err.message }, { status: 413 });
    return ${NextResponse}.json({ error: err.message }, { status: 500 });
  }
}
  `

  return body
}

export const writeDeleteFoo = (prisma: string, idKind: RecordIdKind, modelName: string) => {

  const body = code`
export async function DELETE(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  ${parsedId(idKind)}

  try {
    const { undo } = await ${undoablePrismaWrite}(prisma, {
      model: ${JSON.stringify(modelName)},
      operation: "DELETE",
      id,
      audit: await ${panelAuditContext}("Delete"),
      undoable: ${wantsUndo}(req),
      write: (tx) => ${inTransaction(prisma)}.delete({ where: { id } }),
    });
    return ${NextResponse}.json({ success: true }, { headers: ${undoHeaders}(undo) });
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
export const writeDuplicateFoo = (model: string, delegate: string) => {

  const body = code`
export async function POST(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const request = await req.json().catch(() => null);
    const outcome = await ${duplicatePrismaRecord}(prisma, {
      model: ${JSON.stringify(model)},
      delegate: ${JSON.stringify(delegate)},
      sourceId: id,
      request,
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
