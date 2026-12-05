import { code, imp } from "ts-poet";

const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const sanitizeInput = imp("sanitizeInput@@/lib/crud/resolve-filters");
const duplicatePrismaRecord = imp("duplicatePrismaRecord@@/lib/crud/prisma-duplication");
const DuplicationError = imp("DuplicationError@@/lib/crud/duplicate-records");

export const writeReadFoo = (prisma: string) => {

  const body = code`
 export async function GET(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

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

export const writeUpdateFoo = (prisma: string) => {

  const body = code`
export async function PUT(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const body = await req.json();
    const sanitized = ${sanitizeInput}(body);
    const record = await ${prisma}.update({ where: { id }, data: sanitized });
    return ${NextResponse}.json(record);
  } catch (err: any) {
    return ${NextResponse}.json({ error: err.message }, { status: 500 });
  }
}
  `

  return body
}

export const writeDeleteFoo = (prisma: string) => {

  const body = code`
export async function DELETE(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    await ${prisma}.delete({ where: { id } });
    return ${NextResponse}.json({ success: true });
  } catch (err: any) {
    return ${NextResponse}.json({ error: err.message }, { status: 500 });
  }
}
  `

  return body
}

/** The AcarajeDuplications ledger as the generator found it in the schema, or null. */
export type PrismaLedger = { model: string; delegate: string } | null;

// POST /api/crud/<Model>/<id> duplicates the record: one confirmed batch of copies, created atomically.
export const writeDuplicateFoo = (model: string, delegate: string, ledger: PrismaLedger) => {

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
      ledger: ${JSON.stringify(ledger)},
    });
    return ${NextResponse}.json(outcome, { status: outcome.replayed ? 200 : 201 });
  } catch (err: any) {
    if (err instanceof ${DuplicationError}) {
      return ${NextResponse}.json({ error: err.message, issues: err.issues }, { status: err.status });
    }
    return ${NextResponse}.json({ error: err.message || "Failed to duplicate record" }, { status: 500 });
  }
}
  `

  return body
}
