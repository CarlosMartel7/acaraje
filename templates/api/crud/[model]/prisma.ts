import { code, imp } from "ts-poet";
import { writeBulkRulesDeclaration } from "../../../lib/crud/bulk-records";
import { RecordIdKind } from "../../../lib/crud/record-ids";

// Ts-poet imports
const AuditEventTooLargeError = imp("AuditEventTooLargeError@@/lib/audit/context");
const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const parseFiltersParam = imp("parseFiltersParam@@/lib/crud/resolve-filters");
const parseListPaging = imp("parseListPaging@@/lib/crud/page-size");
const resolveListQuery = imp("resolveListQuery@@/lib/crud/resolve-filters");
const filterSchema = imp("filterSchema@@/lib/crud/filter-schema");
const buildPrismaListArgs = imp("buildPrismaListArgs@@/lib/crud/prisma-filters");
const sanitizeInput = imp("sanitizeInput@@/lib/crud/resolve-filters");
const parseRecordIds = imp("parseRecordIds@@/lib/crud/record-ids");
const Prisma = imp("Prisma@@prisma/client");
const withAuditContext = imp("withAuditContext@@/lib/audit/context");
const panelAuditContext = imp("panelAuditContext@@/lib/audit/actor");
const prepareMappedFields = imp("prepareMappedFields@@/lib/crud/field-writes");
const FieldValidationError = imp("FieldValidationError@@/lib/crud/field-writes");
const previewPrismaBulkUpdate = imp("previewPrismaBulkUpdate@@/lib/crud/prisma-bulk-update");
const commitPrismaBulkUpdate = imp("commitPrismaBulkUpdate@@/lib/crud/prisma-bulk-update");
const BulkUpdateError = imp("BulkUpdateError@@/lib/crud/bulk-records");
const readBulkUpdateLimit = imp("readBulkUpdateLimit@@/lib/crud/bulk-update");
const undoablePrismaWrite = imp("undoablePrismaWrite@@/lib/crud/prisma-reversals");
const wantsUndo = imp("wantsUndo@@/lib/crud/undo");
const undoHeaders = imp("undoHeaders@@/lib/crud/undo");

// The delegate expression ("prisma.product") as reached through a transaction client ("tx.product").
const inTransaction = (prisma: string) => prisma.replace(/^prisma\./, "tx.");

export function writeReadFoo(
  model: PrismaSchema.PrismaModel,
  prisma: string,
  caseInsensitive: boolean,
) {
  const body = code`
    const MODEL = ${JSON.stringify(model.name)};

    export async function GET(req: ${NextRequest}) {
      const { searchParams } = new URL(req.url);
      const paging = ${parseListPaging}({ page: searchParams.get("page"), pageSize: searchParams.get("pageSize") });
      if (!paging.ok) return ${NextResponse}.json({ error: paging.error }, { status: 400 });
      const { page, pageSize } = paging;
      const search = searchParams.get("search") || "";

      try {
        const filtersParam = ${parseFiltersParam}(searchParams.get("filters") || "");
        if (!filtersParam.ok) {
          return ${NextResponse}.json({ error: filtersParam.error }, { status: 400 });
        }

        const query = ${resolveListQuery}(
          {
            filters: filtersParam.filters,
            sortField: searchParams.get("sortField") || "",
            sortOrder: searchParams.get("sortOrder") || "",
          },
          ${filterSchema},
          MODEL,
        );
        if (!query.ok) {
          return ${NextResponse}.json({ error: query.error }, { status: 400 });
        }

        const { where, orderBy } = ${buildPrismaListArgs}({
          filter: query.filter,
          orderBy: query.orderBy,
          search,
          searchFields: ${filterSchema}.models[MODEL].searchFields,
          caseInsensitive: ${caseInsensitive},
        });

        const [records, total] = await Promise.all([
          ${prisma}.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            ...(orderBy ? { orderBy } : {}),
          }),
          ${prisma}.count({ where }),
        ]);

        return ${NextResponse}.json({
          records,
          total,
          page,
          pageSize,
          pageCount: Math.ceil(total / pageSize),
        });
      } catch (err: any) {
        return ${NextResponse}.json({ error: err.message || "Failed to fetch records" }, { status: 500 });
      }
    }
  `;

  return body;
}

// The panel's forms send the model's own columns (foreign keys included), which is Prisma's
// "unchecked" input shape. The body is only cast to it: Prisma validates the values at runtime.
export const writeCreateFoo = (
  prisma: string,
  modelName: string,
) => {

  const body = code`
  export async function POST(req: ${NextRequest}) {

  try {
    const body = await req.json();
    // Mapped fields (file references, colors) are validated and may clear the field.
    const sanitized = {
      ...${sanitizeInput}(body),
      ...(await ${prepareMappedFields}(${JSON.stringify(modelName)}, body, { action: "create" })),
    } as ${Prisma}.${modelName}UncheckedCreateInput;

    // Undo, when the panel offers it, is kept on the server; the response carries only its ticket.
    const { result: record, undo } = await ${undoablePrismaWrite}(prisma, {
      model: ${JSON.stringify(modelName)},
      operation: "INSERT",
      audit: await ${panelAuditContext}("Create"),
      undoable: ${wantsUndo}(req),
      write: (tx) => ${inTransaction(prisma)}.create({ data: sanitized }),
    });

    return ${NextResponse}.json(record, { status: 201, headers: ${undoHeaders}(undo) });
  } catch (err: any) {
    // A mapped field's value was refused: nothing was written, and each problem names its field.
    if (err instanceof ${FieldValidationError}) return ${NextResponse}.json({ error: err.message, fieldIssues: err.fieldIssues }, { status: err.status });
    // Nothing was changed; the message tells the user to retry in smaller batches.
    if (err instanceof ${AuditEventTooLargeError}) return ${NextResponse}.json({ error: err.message }, { status: 413 });
    return ${NextResponse}.json({ error: err.message || "Failed to create record" }, { status: 500 });
  }
}
`

  return body
}

export const writeDeleteFoo = (
  prisma: string,
  idKind: RecordIdKind,
) => {

  const body = code`
export async function DELETE(
  req: ${NextRequest},
) {
  try {

    const body = await req.json();
    const audit = await ${panelAuditContext}("Delete");
    if (body.all === true) {
      const result = await ${withAuditContext}(prisma, audit, (tx) => ${inTransaction(prisma)}.deleteMany({}));
      return ${NextResponse}.json({ success: true, deleted: result.count });
    }

    const rawIds: unknown[] = Array.isArray(body.ids) ? body.ids : [body.id].filter(Boolean);
    if (rawIds.length === 0) {
      return ${NextResponse}.json({ error: "No ids provided" }, { status: 400 });
    }
    const ids = ${parseRecordIds}(rawIds, ${JSON.stringify(idKind)});
    if (!ids) {
      return ${NextResponse}.json({ error: "Invalid id" }, { status: 400 });
    }

    const result = await ${withAuditContext}(prisma, audit, (tx) => ${inTransaction(prisma)}.deleteMany({ where: { id: { in: ids } } }));
    return ${NextResponse}.json({ success: true, deleted: result.count });
  } catch (err: any) {
    // Nothing was changed; the message tells the user to retry in smaller batches.
    if (err instanceof ${AuditEventTooLargeError}) return ${NextResponse}.json({ error: err.message }, { status: 413 });
    return ${NextResponse}.json(
      { error: err.message || "Failed to delete records" },
      { status: 500 }
    );
  }
}
`

  return body
}

// PATCH /api/crud/<Model> is Bulk Update (lib/crud/bulk-records.ts). Its body names the intent:
// "preview" answers the read-only review of a change, nothing written; "commit" writes a reviewed
// change, all or nothing, in one transaction.
export const writeBulkUpdateFoo = (
  modelName: string,
  delegate: string,
  caseInsensitive: boolean,
  table: string,
  provider: string,
  rulesPending: boolean,
) => code`
${writeBulkRulesDeclaration(rulesPending)}
export async function PATCH(req: ${NextRequest}) {
  try {
    const body = await req.json().catch(() => null);
    const options = {
      model: ${JSON.stringify(modelName)},
      delegate: ${JSON.stringify(delegate)},
      request: body,
      limit: ${readBulkUpdateLimit}(process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS),
      caseInsensitive: ${caseInsensitive},
      rules: BULK_RULES,
    };
    if (body?.intent === "preview") return ${NextResponse}.json(await ${previewPrismaBulkUpdate}(prisma, options));
    if (body?.intent === "commit") {
      const audit = await ${panelAuditContext}("Update");
      return ${NextResponse}.json(
        await ${commitPrismaBulkUpdate}(prisma, { ...options, table: ${JSON.stringify(table)}, provider: ${JSON.stringify(provider)}, audit }),
      );
    }
    return ${NextResponse}.json({ error: 'A bulk request needs an intent: "preview" or "commit"' }, { status: 400 });
  } catch (err: any) {
    if (err instanceof ${BulkUpdateError}) return ${NextResponse}.json({ error: err.message }, { status: err.status });
    // Nothing was changed; the message tells the user to retry in smaller batches.
    if (err instanceof ${AuditEventTooLargeError}) return ${NextResponse}.json({ error: err.message }, { status: 413 });
    // Unexpected: the driver's message can carry hosts, credentials or row values, so it stays in the server log.
    console.error("Bulk update failed", err);
    return ${NextResponse}.json({ error: "Bulk update failed" }, { status: 500 });
  }
}
`
