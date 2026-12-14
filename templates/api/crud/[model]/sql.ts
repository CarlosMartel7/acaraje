import { code, imp } from "ts-poet";
import { writeBulkRulesDeclaration } from "../../../lib/crud/bulk-records";

// Ts-poet imports
const AuditEventTooLargeError = imp("AuditEventTooLargeError@@/lib/audit/context");
const NextRequest = imp("NextRequest@next/server");
const NextResponse = imp("NextResponse@next/server");
const parseFiltersParam = imp("parseFiltersParam@@/lib/crud/resolve-filters");
const parseListPaging = imp("parseListPaging@@/lib/crud/page-size");
const resolveListQuery = imp("resolveListQuery@@/lib/crud/resolve-filters");
const filterSchema = imp("filterSchema@@/lib/crud/filter-schema");
const buildKyselyWhere = imp("buildKyselyWhere@@/lib/crud/kysely-filters");
const applyKyselyOrder = imp("applyKyselyOrder@@/lib/crud/kysely-filters");
const sanitizeInput = imp("sanitizeInput@@/lib/crud/resolve-filters");
const withAuditContext = imp("withAuditContext@@/lib/audit/context");
const panelAuditContext = imp("panelAuditContext@@/lib/audit/actor");
const insertRecord = imp("insertRecord@@/lib/crud/kysely-writes");
const prepareMappedFields = imp("prepareMappedFields@@/lib/crud/field-writes");
const FieldValidationError = imp("FieldValidationError@@/lib/crud/field-writes");
const previewKyselyBulkUpdate = imp("previewKyselyBulkUpdate@@/lib/crud/kysely-bulk-update");
const commitKyselyBulkUpdate = imp("commitKyselyBulkUpdate@@/lib/crud/kysely-bulk-update");
const BulkUpdateError = imp("BulkUpdateError@@/lib/crud/bulk-records");
const readBulkUpdateLimit = imp("readBulkUpdateLimit@@/lib/crud/bulk-update");
const undoableKyselyWrite = imp("undoableKyselyWrite@@/lib/crud/kysely-reversals");
const wantsUndo = imp("wantsUndo@@/lib/crud/undo");
const undoHeaders = imp("undoHeaders@@/lib/crud/undo");

/** The database a pure-SQL project targets, as the Kysely adapter (lib/crud/kysely-filters.ts) names it. */
export type SqlDialect = "postgresql" | "mysql" | "sqlite";

export function writeReadFoo(
  model: PrismaSchema.PrismaModel,
  db: string,
  table: string,
  dialect: SqlDialect,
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

        const applyWhere = (eb: any) =>
          ${buildKyselyWhere}(eb, {
            table: ${JSON.stringify(table)},
            filter: query.filter,
            search,
            searchFields: ${filterSchema}.models[MODEL].searchFields,
            dialect: ${JSON.stringify(dialect)},
          });

        const recordsQuery = ${applyKyselyOrder}(
          ${db}.selectFrom("${table}").selectAll().where(applyWhere),
          query.orderBy,
          ${filterSchema}.models[MODEL].fieldKinds,
          ${JSON.stringify(dialect)},
        ).limit(pageSize).offset((page - 1) * pageSize);

        const countQuery = ${db}
          .selectFrom("${table}")
          .select((eb) => eb.fn.countAll<number | string | bigint>().as("count"))
          .where(applyWhere);

        const [records, countResult] = await Promise.all([
          recordsQuery.execute(),
          countQuery.executeTakeFirst(),
        ]);

        const total = Number(countResult?.count ?? 0);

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

export const writeCreateFoo = (
  db: string,
  table: string,
) => {

  const body = code`
  export async function POST(req: ${NextRequest}) {

  try {
    const body = await req.json();
    // Mapped fields (file references, colors) are validated and may clear the field.
    const sanitized = { ...${sanitizeInput}(body), ...(await ${prepareMappedFields}("${table}", body, { action: "create" })) };

    // lib/crud/kysely-writes.ts answers with the record as stored, on every database.
    // Undo, when the panel offers it, is kept on the server; the response carries only its ticket.
    const { result: record, undo } = await ${undoableKyselyWrite}(${db}, {
      model: "${table}",
      operation: "INSERT",
      audit: await ${panelAuditContext}("Create"),
      undoable: ${wantsUndo}(req),
      write: (trx) => ${insertRecord}(trx, "${table}", sanitized),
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
  db: string,
  table: string,
) => {

  const body = code`
export async function DELETE(
  req: ${NextRequest},
) {
  try {

    const body = await req.json();
    const audit = await ${panelAuditContext}("Delete");
    if (body.all === true) {
      const result = await ${withAuditContext}(${db}, audit, (trx) => trx.deleteFrom("${table}").executeTakeFirst());
      return ${NextResponse}.json({ success: true, deleted: Number(result.numDeletedRows ?? 0) });
    }

    const ids = Array.isArray(body.ids) ? body.ids : [body.id].filter(Boolean);
    if (ids.length === 0) {
      return ${NextResponse}.json({ error: "No ids provided" }, { status: 400 });
    }

    const result = await ${withAuditContext}(${db}, audit, (trx) => trx.deleteFrom("${table}").where("id", "in", ids).executeTakeFirst());
    return ${NextResponse}.json({ success: true, deleted: Number(result.numDeletedRows ?? 0) });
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
export const writeBulkUpdateFoo = (db: string, table: string, dialect: SqlDialect, rulesPending: boolean) => code`
${writeBulkRulesDeclaration(rulesPending)}
export async function PATCH(req: ${NextRequest}) {
  try {
    const body = await req.json().catch(() => null);
    const options = {
      model: ${JSON.stringify(table)},
      request: body,
      limit: ${readBulkUpdateLimit}(process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS),
      dialect: ${JSON.stringify(dialect)} as const,
      rules: BULK_RULES,
    };
    if (body?.intent === "preview") return ${NextResponse}.json(await ${previewKyselyBulkUpdate}(${db}, options));
    if (body?.intent === "commit") {
      const audit = await ${panelAuditContext}("Update");
      return ${NextResponse}.json(await ${commitKyselyBulkUpdate}(${db}, { ...options, audit }));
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
