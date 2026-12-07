import { code, imp } from "ts-poet";
import { RecordIdKind } from "../../../../lib/crud/record-ids";

const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const sanitizeInput = imp("sanitizeInput@@/lib/crud/resolve-filters");
const parseRecordId = imp("parseRecordId@@/lib/crud/record-ids");
const Prisma = imp("Prisma@@prisma/client");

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
    const sanitized = ${sanitizeInput}(body) as ${Prisma}.${modelName}UncheckedUpdateInput;
    const record = await ${prisma}.update({ where: { id }, data: sanitized });
    return ${NextResponse}.json(record);
  } catch (err: any) {
    return ${NextResponse}.json({ error: err.message }, { status: 500 });
  }
}
  `

  return body
}

export const writeDeleteFoo = (prisma: string, idKind: RecordIdKind) => {

  const body = code`
export async function DELETE(
  req: ${NextRequest},
  { params }: { params: Promise<{ id: string }> }
) {
  ${parsedId(idKind)}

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
